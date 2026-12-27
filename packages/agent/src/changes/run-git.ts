import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";

import { ChangesFailure } from "@jbwittner/shepod-common";

import { ChangesError } from "./changes-error.ts";

/** A file that is empty for Git. */
const NO_FILE = "/dev/null";

/** The only variables of the agent that Git gets: the others hold its tokens, or could change what Git does. */
const KEPT_VARIABLES = ["PATH", "TMPDIR"];

/** Only what the repository holds is read: no other configuration, no download, no question. */
const GIT_VARIABLES = {
  HOME: NO_FILE,
  LC_ALL: "C",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: NO_FILE,
  GIT_ATTR_NOSYSTEM: "1",
  GIT_NO_LAZY_FETCH: "1",
  // No protocol has this name: nothing can be downloaded.
  GIT_ALLOW_PROTOCOL: "none",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_TERMINAL_PROMPT: "0",
  // A file name is never a pattern.
  GIT_LITERAL_PATHSPECS: "1",
} as const;

/** Largest output that is kept when the caller gives no limit: the names of very many files. */
const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;

/** The code of the error of a program that does not exist. */
const NOT_FOUND_CODE = "ENOENT";

/** How to run Git. */
export type GitRunOptions = {
  /** Kills Git when the time is over. */
  signal: AbortSignal;
  input?: Buffer;
  /** Git is killed once it has written more. */
  maxBytes?: number;
};

/** How one run of Git ended. */
export type GitRun = {
  /** Null when Git was killed since its output was too long. */
  exitCode: number | null;
  output: Buffer;
  isCut: boolean;
};

/** Runs Git with these arguments; rejects with a ChangesError when it cannot run or the time is over. */
export function runGit(args: readonly string[], options: GitRunOptions): Promise<GitRun> {
  const { signal, input = Buffer.alloc(0), maxBytes = DEFAULT_MAX_BYTES } = options;
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      throw new ChangesError(ChangesFailure.tooLong);
    }
    const env: Record<string, string> = { ...GIT_VARIABLES };
    for (const name of KEPT_VARIABLES) {
      const value = process.env[name];
      if (value !== undefined) {
        env[name] = value;
      }
    }
    const git: ChildProcessWithoutNullStreams = spawn("git", args, {
      env,
      signal,
      killSignal: "SIGKILL",
    });
    const pieces: Buffer[] = [];
    let length = 0;
    git.stdout.on("data", (piece: Buffer) => {
      pieces.push(piece);
      length += piece.length;
      if (length > maxBytes) {
        git.kill("SIGKILL");
      }
    });
    // Read, so that Git never waits, but not kept: its words may quote a file.
    git.stderr.resume();
    git.stdin.on("error", () => {
      // Git may end before it reads everything: its exit code says enough.
    });
    git.stdin.end(input);
    git.on("error", (error: NodeJS.ErrnoException) => {
      if (signal.aborted) {
        reject(new ChangesError(ChangesFailure.tooLong));
      } else if (error.code === NOT_FOUND_CODE) {
        reject(new ChangesError(ChangesFailure.noGit));
      } else {
        reject(error);
      }
    });
    git.on("close", (exitCode) => {
      const output = Buffer.concat(pieces);
      const isCut = output.length > maxBytes;
      resolve({ exitCode, output: output.subarray(0, maxBytes), isCut });
    });
  });
}
