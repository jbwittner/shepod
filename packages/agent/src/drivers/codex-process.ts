import { type ChildProcess, spawn } from "node:child_process";
import { createRequire } from "node:module";

import { log } from "@jbwittner/shepod-common";

import { CodexClient } from "./codex-rpc.ts";
import { codexArguments, codexEnvironment, writeCodexConfig } from "./codex-settings.ts";

/** The launcher of Codex in its npm package: found from here, never from the PATH. */
const CODEX_PROGRAM = "@openai/codex/bin/codex.js";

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

/** Starts Codex with this home folder; rejects, once the process has ended, when it does not initialize. */
export type StartCodex = (home: string) => Promise<CodexProcess>;

/** What a start of Codex needs. The agent gives the environment only. */
export type StartCodexOptions = {
  /** The agent's own process.env, which is filtered. */
  environment: NodeJS.ProcessEnv;
  /** For the check with the real Codex: TOML values by name, which win over the forced ones. */
  settings?: Record<string, string>;
  /** For the same check: variables added after the filter. */
  extraEnvironment?: Record<string, string>;
  /** For the unit tests, which never start Codex: the path of a Node program in its place. */
  program?: string;
};

/** Gives the function that starts Codex; nothing on the disk or in the environment changes its settings. */
export function createStartCodex(options: StartCodexOptions): StartCodex {
  return async (home) => {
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
    const ending = Promise.withResolvers<undefined>();
    let closing: Promise<void> | undefined;
    let outputTimer: NodeJS.Timeout | undefined;
    child.once("error", (error) => {
      log("error", "codex was not started", { reason: error.message });
      child.stdout.destroy();
      ending.resolve(undefined);
    });
    child.once("exit", (exitCode, signal) => {
      if (closing === undefined) {
        log("warn", "codex ended by itself", { exitCode, signal });
      }
      killGroup(child);
      outputTimer = setTimeout(() => {
        child.stdout.destroy();
      }, OUTPUT_END_TIMEOUT_MS);
    });
    // After "exit": the output has then been read to its end.
    child.once("close", () => {
      clearTimeout(outputTimer);
      ending.resolve(undefined);
    });
    const client = new CodexClient({
      input: child.stdin,
      output: child.stdout,
      onLineTooLong: () => {
        killGroup(child);
      },
    });

    /** Closes the input, then waits for the end, which a kill brings after CODEX_EXIT_TIMEOUT_MS. */
    async function endProcess(): Promise<void> {
      child.stdin.end();
      const timer = setTimeout(() => {
        log("warn", "codex did not end in time: killed");
        killGroup(child);
      }, CODEX_EXIT_TIMEOUT_MS);
      await ending.promise;
      clearTimeout(timer);
    }

    /** Ends the process once, however many times it is called. */
    function close(): Promise<void> {
      if (closing === undefined) {
        closing = endProcess();
      }
      return closing;
    }

    try {
      await client.request("initialize", INITIALIZE_PARAMS);
    } catch (error: unknown) {
      await close();
      throw error;
    }
    client.notify("initialized");
    return { client, ended: ending.promise, close };
  };
}

/** Kills the process and all its group; does nothing when none of them is left, or none ever started. */
function killGroup(child: ChildProcess): void {
  if (child.pid !== undefined) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // Nobody is left in the group.
    }
  }
}
