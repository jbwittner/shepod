import { spawn } from "node:child_process";
import { createRequire } from "node:module";

import { log } from "@jbwittner/shepod-common";

import { CodexClient } from "./codex-rpc.ts";
import {
  codexArguments,
  codexEnvironment,
  refuseMachineSettings,
  writeCodexConfig,
} from "./codex-settings.ts";

/** The launcher of Codex in its npm package: found from here, never from the PATH. */
const CODEX_PROGRAM = "@openai/codex/bin/codex.js";

/** Where Codex looks for the settings of the whole machine. */
const MACHINE_FOLDER = "/etc/codex";

/** The error code of the system when nobody is left to receive a signal. */
const NO_SUCH_PROCESS = "ESRCH";

/**
 * How long Codex may take to end once its input is closed, before it is killed. It takes up to 5 s,
 * and more only during a renewal of the login, when nobody closes it.
 */
export const CODEX_EXIT_TIMEOUT_MS = 10_000;

/** How long the output may stay open after the end of Codex, when a program out of its group holds it. */
const OUTPUT_END_TIMEOUT_MS = 2_000;

/** What Shepod says of itself, with the experimental API that Codex's questions need. */
const INITIALIZE_PARAMS = {
  clientInfo: { name: "shepod", title: null, version: "0.0.0" },
  capabilities: { experimentalApi: true, requestAttestation: false },
};

/** A `codex app-server` that runs, ready for requests. */
export type CodexProcess = {
  client: CodexClient;
  /** Resolves once the process has ended, whatever the reason, and its last lines were read. */
  ended: Promise<void>;
  /** Closes Codex's input, and kills it if it stays; resolves once it has ended, and never rejects. */
  close(): Promise<void>;
};

/**
 * Starts Codex with this home folder. Rejects when it is not started, with a CodexMachineSettingsError
 * because of the machine's settings, or does not initialize; no process is left then. The signal gives
 * the start up: never abort it while Codex may renew its login, which it does before it initializes.
 */
export type StartCodex = (home: string, signal?: AbortSignal) => Promise<CodexProcess>;

/** What a start of Codex needs. The agent gives the environment only. */
export type StartCodexOptions = {
  /** The agent's own process.env, which is filtered. */
  environment: NodeJS.ProcessEnv;
  /** For the check with the real Codex: TOML values by name, which win over the forced ones. */
  settings?: Record<string, string>;
  /** For the same check: variables added after the filter. */
  extraEnvironment?: Record<string, string>;
  /** For the unit tests: a folder in place of /etc/codex. */
  machineFolder?: string;
  /** For the unit tests, which never start Codex: the path of a Node program in its place. */
  program?: string;
};

/**
 * Gives the function that starts Codex. Before each start, it filters the variables, sets aside the
 * files of `~/.codex` that change the settings, and refuses those of the machine; not what comes later.
 */
export function createStartCodex(options: StartCodexOptions): StartCodex {
  return async (home, signal) => {
    refuseMachineSettings(options.machineFolder ?? MACHINE_FOLDER);
    writeCodexConfig(home);
    const program = options.program ?? createRequire(import.meta.url).resolve(CODEX_PROGRAM);
    const child = spawn(process.execPath, [program, ...codexArguments(options.settings)], {
      // Not the agent's folder, whose own .codex/config.toml Codex would read.
      cwd: home,
      // A group of its own, so that a kill also reaches what the launcher started.
      detached: true,
      env: { ...codexEnvironment(options.environment, home), ...options.extraEnvironment },
      // Its errors may quote the user's words: they are not even read.
      stdio: ["pipe", "pipe", "ignore"],
    });
    const starting = Promise.withResolvers<undefined>();
    const ending = Promise.withResolvers<undefined>();
    let closing: Promise<void> | undefined;
    let hasExited = false;
    let isLineTooLong = false;
    let exitTimer: NodeJS.Timeout | undefined;
    let outputTimer: NodeJS.Timeout | undefined;

    /** Kills the process and all its group; does nothing once it has exited: its id may be another's. */
    function killGroup(): void {
      if (!hasExited && child.pid !== undefined) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch (error: unknown) {
          const { code } = error as NodeJS.ErrnoException;
          if (code !== NO_SUCH_PROCESS) {
            log("error", "the group of codex was not killed", { code });
          }
        }
      }
    }

    child.once("spawn", () => {
      starting.resolve(undefined);
    });
    child.once("error", (error: NodeJS.ErrnoException) => {
      log("error", "codex was not started", { code: error.code });
      starting.reject(new Error(`codex was not started: ${error.code ?? error.name}`));
    });
    child.once("exit", (exitCode, signal) => {
      const hasEndedByItself = closing === undefined && !isLineTooLong;
      if (hasEndedByItself) {
        log("warn", "codex ended by itself", { exitCode, signal });
      }
      clearTimeout(exitTimer);
      // What the launcher started may be left.
      killGroup();
      hasExited = true;
      outputTimer = setTimeout(() => {
        child.stdout.destroy();
      }, OUTPUT_END_TIMEOUT_MS);
    });
    // After "exit": the output has then been read to its end.
    child.once("close", () => {
      clearTimeout(outputTimer);
      ending.resolve(undefined);
    });
    // Without a process, Node may give no streams at all.
    await starting.promise;
    const client = new CodexClient({
      input: child.stdin,
      output: child.stdout,
      onLineTooLong: () => {
        isLineTooLong = true;
        killGroup();
      },
    });

    /** Closes the input, then waits for the end, which a kill brings after CODEX_EXIT_TIMEOUT_MS. */
    async function endProcess(): Promise<void> {
      child.stdin.end();
      if (!hasExited) {
        exitTimer = setTimeout(() => {
          log("warn", "codex did not end in time: killed");
          killGroup();
        }, CODEX_EXIT_TIMEOUT_MS);
      }
      await ending.promise;
    }

    /** Ends the process once, however many times it is called. */
    function close(): Promise<void> {
      if (closing === undefined) {
        closing = endProcess();
      }
      return closing;
    }

    /** Closes a Codex that is no longer wanted: its request then fails. */
    function onAbort(): void {
      void close();
    }

    signal?.addEventListener("abort", onAbort);
    if (signal?.aborted === true) {
      onAbort();
    }
    try {
      await client.request("initialize", INITIALIZE_PARAMS);
    } catch (error: unknown) {
      await close();
      throw error;
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
    client.notify("initialized");
    return { client, ended: ending.promise, close };
  };
}
