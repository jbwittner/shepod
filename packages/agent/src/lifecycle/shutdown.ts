import { log } from "@jbwittner/shepod-common";

import type { CoreConnection } from "../core-connection/connection.ts";
import type { CodexSession } from "../drivers/codex-session.ts";
import type { AgentDriver } from "../turns/agent-driver.ts";
import { describeError } from "../turns/describe-error.ts";
import { endTurns } from "../turns/end-turns.ts";
import type { TurnRunner } from "../turns/turn-runner.ts";

/**
 * Longest wait for the turns and their driver at a shutdown: a little more than the 10 s after which
 * the runner gives up a driver, so that the driver is closed even then.
 */
const TURNS_END_TIMEOUT_MS = 11_000;

/** Longest wait for a graceful shutdown: 11 s for the turns, 4 s left. */
const SHUTDOWN_TIMEOUT_MS = 15_000;

/**
 * The same with Codex: 11 s for the turns, 51 s for a renewal of its login, 12 s for its end, 1 s left.
 * Too short in one case, of 93 s: a start of 30 s, during the turns, that did not renew a login to renew.
 */
const CODEX_SHUTDOWN_TIMEOUT_MS = 75_000;

/** Exit code once the shutdown completed. */
const EXIT_CODE_CLEAN = 0;

/** Exit code when the shutdown took too long or failed, or when an error caused it. */
const EXIT_CODE_FORCED = 1;

/** The parts of the agent to stop, and how to end its process. */
export type ShutdownOptions = {
  /** Stops the regular checks of what the agent misses. */
  stopChecks: () => void;
  connection: Pick<CoreConnection, "stop">;
  runner: Pick<TurnRunner, "stopAll">;
  driver: Pick<AgentDriver, "close">;
  /** Undefined for an agent without Codex. */
  session: Pick<CodexSession, "prepareClose" | "close"> | undefined;
  /** Closes the HTTP API. */
  closeApi: () => Promise<void>;
  /** Ends the process with this code. */
  exit: (code: number) => void;
};

/**
 * Ends the agent, on a signal or after an error: always through the end of Codex, which loses its
 * login when it is cut during a renewal. The first call does it, the next ones wait for the same end.
 */
export class Shutdown {
  readonly #options: ShutdownOptions;
  #end: Promise<void> | undefined;
  #exitCode = EXIT_CODE_CLEAN;
  #hasCrashed = false;

  /** A shutdown that does nothing until it is asked for. */
  constructor(options: ShutdownOptions) {
    this.#options = options;
  }

  /** Ends the agent for this reason, such as a signal, and exits without an error; never rejects. */
  stop(reason: string): Promise<void> {
    if (this.#end === undefined) {
      log("info", "shutting down", { reason });
      this.#end = this.#run();
    }
    return this.#end;
  }

  /** The same, but exits with an error code; the caller logs what failed. */
  fail(reason: string): Promise<void> {
    this.#exitCode = EXIT_CODE_FORCED;
    return this.stop(reason);
  }

  /** The same after an error that nobody caught: logs its name only, since its message may hold anything. */
  crash(error: unknown): Promise<void> {
    if (!this.#hasCrashed) {
      // Once: an error of the output itself would otherwise come back at each line.
      this.#hasCrashed = true;
      log("error", "an error was not caught: the agent stops", {
        error: describeError(error).name,
      });
    }
    return this.fail("uncaught error");
  }

  /** Closes the connection to the core, ends the turns, then Codex, closes the HTTP API, then exits. */
  async #run(): Promise<void> {
    const { stopChecks, connection, runner, driver, session, closeApi, exit } = this.#options;
    let timeoutMs = SHUTDOWN_TIMEOUT_MS;
    if (session !== undefined) {
      timeoutMs = CODEX_SHUTDOWN_TIMEOUT_MS;
    }
    setTimeout(() => {
      // In a container, Codex ends with it, even during a renewal. Elsewhere, its input is closed:
      // it then leaves by itself.
      exit(EXIT_CODE_FORCED);
    }, timeoutMs).unref();
    await this.#attempt("checks", stopChecks);
    // First, so that no turn starts any more; Nest's shutdown hook then finds it already closed.
    await this.#attempt("connection", () => {
      connection.stop();
    });
    // At once: Codex could otherwise start while the turns end, and take its 30 s after them.
    await this.#attempt("start of codex", () => {
      session?.prepareClose();
    });
    await endTurns(runner, driver, TURNS_END_TIMEOUT_MS);
    // Even if a turn was given up: this waits for a renewal of the login, then ends Codex.
    await this.#attempt("codex", () => session?.close());
    // Last: the health checks answer until then.
    await this.#attempt("api", closeApi);
    exit(this.#exitCode);
  }

  /** Stops one part of the agent; its failure is logged and never keeps the next ones from stopping. */
  async #attempt(part: string, stop: () => Promise<void> | void): Promise<void> {
    try {
      await stop();
    } catch (error: unknown) {
      this.#exitCode = EXIT_CODE_FORCED;
      log("error", "a part of the agent was not stopped", {
        part,
        error: describeError(error).name,
      });
    }
  }
}
