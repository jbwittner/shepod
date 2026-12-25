import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { AUTHORIZATION_HEADER } from "@jbwittner/shepod-common";

import { CoreEnv } from "../config/config.ts";
import { CoreSecretEnv } from "../config/secrets.ts";
import { type RepositoryTree, type TreeFile, TreeFileKind } from "./repository-tree.ts";

/** Where the repository is, and how to read it. */
export type GitRepositoryOptions = {
  /** Its address, without credentials. */
  url: string;
  /** The branch to follow. */
  branch: string;
  /** What gives access to it; undefined for a public one. */
  token: string | undefined;
};

/** The repository cannot be read now. Its message is shown: it never holds the token nor Git's words. */
export class RepositoryError extends Error {
  /** An error with this message, made for the user. */
  constructor(message: string) {
    super(message);
    this.name = "RepositoryError";
  }
}

/** The user name sent with a token: the hosts read the token only, but want a name. */
const TOKEN_USER = "x-access-token";

/** Start of the names of the temporary folders. */
const FOLDER_PREFIX = "shepod-config-";

/** Where Git reads the configuration of the user, replaced by nothing. */
const NO_FILE = "/dev/null";

/** Variables passed on to Git: where it is, the proxy and the certificates of the machine. */
const KEPT_VARIABLES = [
  "PATH",
  "TMPDIR",
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "NO_PROXY",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "GIT_SSL_CAINFO",
];

/** Modes of Git for the entries that are not plain files. */
const EXECUTABLE_MODE = "100755";
const LINK_MODE = "120000";
const SUBMODULE_MODE = "160000";

/** One entry of ls-tree: its mode, type, identifier and size, then its path. */
const TREE_ENTRY = /^(\d+) \w+ ([0-9a-f]+) +(\d+|-)\t([\s\S]+)$/;

/** The two ways Git names a commit, and the length of the longer one. */
const SHA1_FORMAT = "sha1";
const SHA256_FORMAT = "sha256";
const SHA256_LENGTH = 64;

/** What ends each entry of ls-tree -z, since a path may hold a line break. */
const ENTRY_END = "\0";

/** Between the header of an object and its content, and after this content. */
const LINE_END = "\n";

/** What Git says when it has no commit for a branch. */
const NO_BRANCH = /couldn't find remote ref/i;

/** What the user reads for each thing that Git may say, the first that matches. */
const EXPLANATIONS: readonly (readonly [RegExp, string])[] = [
  // First: Git may add other words after these.
  [/no space left/i, "The repository is too large for the temporary folder of the core."],
  [
    /authentication failed|could not read (username|password)|returned error: 40[13]/i,
    `The Git host refused the access: check ${CoreSecretEnv.repositoryToken}.`,
  ],
  [/not found|returned error: 404/i, "The repository was not found, or the token cannot read it."],
  [
    /returned error: 30\d|redirect/i,
    `The repository has moved: set its new address in ${CoreEnv.repositoryUrl}.`,
  ],
  [/returned error: \d+/i, "The Git host answered with an error."],
  [
    /could not resolve|failed to connect|couldn't connect|connection (refused|reset|was non-properly)|empty reply|syscall/i,
    "The Git host cannot be reached.",
  ],
  [/certificate|ssl/i, "The certificate of the Git host is not trusted."],
];

/** What the user reads for anything else. */
const UNKNOWN_FAILURE_MESSAGE = "Git could not read the repository.";

/** What the user reads when the time is over. */
const TIMED_OUT_MESSAGE = "The Git host did not answer in time.";

/** What the user reads when there is no Git to run. */
const NO_GIT_MESSAGE = "Git is not installed.";

/** How one run of Git ended. */
type GitResult = { exitCode: number | null; output: Buffer; errors: string };

/** The configuration repository, read with the git program: any host that serves Git over HTTPS works. */
export class GitRepository {
  readonly #options: GitRepositoryOptions;
  /** How the host names its commits, known from the last one it gave. */
  #objectFormat = SHA1_FORMAT;

  /** A repository that is not contacted until the first call. */
  constructor(options: GitRepositoryOptions) {
    this.#options = options;
  }

  /** The last commit of the branch, without downloading it; rejects with RepositoryError. */
  async latestCommit(signal: AbortSignal): Promise<string> {
    const { url } = this.#options;
    const reference = this.#reference();
    const output = await withFolder((folder) =>
      this.#git(["ls-remote", "--", url, reference], folder, signal),
    );
    let commit: string | undefined;
    for (const line of output.toString().split(LINE_END)) {
      const [id, name] = line.split("\t");
      // Git also gives the references that only end with this name.
      if (name === reference) {
        commit = id;
      }
    }
    if (commit === undefined) {
      throw this.#unknownBranch();
    }
    this.#objectFormat = commit.length === SHA256_LENGTH ? SHA256_FORMAT : SHA1_FORMAT;
    return commit;
  }

  /**
   * Downloads the last commit of the branch for the time of this work, and gives its result.
   * Rejects with RepositoryError when Git fails, and with the work's own error.
   */
  async readTree<Result>(
    signal: AbortSignal,
    work: (commit: string, tree: RepositoryTree) => Promise<Result>,
  ): Promise<Result> {
    const reference = this.#reference();
    return withFolder(async (folder) => {
      const format = `--object-format=${this.#objectFormat}`;
      await this.#git(["init", "--quiet", "--bare", format], folder, signal);
      const fetch = ["fetch", "--quiet", "--depth=1", "--no-tags", "--"];
      await this.#git([...fetch, this.#options.url, `+${reference}:${reference}`], folder, signal);
      const commit = (await this.#git(["rev-parse", reference], folder, signal)).toString().trim();
      const listing = await this.#git(["ls-tree", "-r", "-z", "-l", commit], folder, signal);
      const tree: RepositoryTree = {
        files: parseTree(listing.toString()),
        read: (files) => this.#readFiles(files, folder, signal),
      };
      return work(commit, tree);
    });
  }

  /** The branch as Git names it in full, so that no tag of the same name is taken. */
  #reference(): string {
    return `refs/heads/${this.#options.branch}`;
  }

  /** The contents of these files, in the same order, read by one run of Git. */
  async #readFiles(
    files: readonly TreeFile[],
    folder: string,
    signal: AbortSignal,
  ): Promise<Buffer[]> {
    const input = files.map((file) => `${file.objectId}${LINE_END}`).join("");
    const output = await this.#git(["cat-file", "--batch"], folder, signal, input);
    const contents: Buffer[] = [];
    let position = 0;
    for (const file of files) {
      const start = output.indexOf(LINE_END, position) + LINE_END.length;
      const end = start + file.size;
      contents.push(output.subarray(start, end));
      position = end + LINE_END.length;
    }
    return contents;
  }

  /** Runs Git in this folder and gives its output; rejects with RepositoryError when it fails. */
  async #git(args: string[], folder: string, signal: AbortSignal, input = ""): Promise<Buffer> {
    const result = await runGit(args, folder, this.#environment(folder), signal, input);
    if (signal.aborted) {
      throw new RepositoryError(TIMED_OUT_MESSAGE);
    }
    if (result.exitCode !== 0) {
      if (NO_BRANCH.test(result.errors)) {
        throw this.#unknownBranch();
      }
      const explanation = EXPLANATIONS.find(([pattern]) => pattern.test(result.errors));
      throw new RepositoryError(explanation?.[1] ?? UNKNOWN_FAILURE_MESSAGE);
    }
    return result.output;
  }

  /**
   * Git's environment: nothing of the machine's configuration, no question, and the token as a
   * header for this host only. A variable is not visible to the other users, as an argument is.
   */
  #environment(folder: string): NodeJS.ProcessEnv {
    const { url, token } = this.#options;
    const { origin, protocol } = new URL(url);
    const settings: [string, string][] = [
      ["core.hooksPath", NO_FILE],
      ["credential.helper", ""],
      ["gc.auto", "0"],
      ["maintenance.auto", "false"],
      ["fetch.recurseSubmodules", "false"],
      // A redirection could lead the token to another host.
      ["http.followRedirects", "false"],
      ["protocol.allow", "never"],
      [`protocol.${protocol.replace(":", "")}.allow`, "always"],
    ];
    if (token !== undefined) {
      const credentials = Buffer.from(`${TOKEN_USER}:${token}`).toString("base64");
      settings.push([
        `http.${origin}/.extraHeader`,
        `${AUTHORIZATION_HEADER}: Basic ${credentials}`,
      ]);
    }
    const environment: NodeJS.ProcessEnv = {
      HOME: folder,
      // The explanations are found in Git's words, which must then be in English.
      LC_ALL: "C",
      GIT_CONFIG_GLOBAL: NO_FILE,
      GIT_CONFIG_NOSYSTEM: "1",
      // Git looks for a repository in the folders above too, and any user may write in the temporary one.
      GIT_CEILING_DIRECTORIES: dirname(folder),
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_COUNT: String(settings.length),
    };
    settings.forEach(([key, value], index) => {
      environment[`GIT_CONFIG_KEY_${index}`] = key;
      environment[`GIT_CONFIG_VALUE_${index}`] = value;
    });
    for (const name of KEPT_VARIABLES) {
      const value = process.env[name];
      if (value !== undefined) {
        environment[name] = value;
      }
    }
    return environment;
  }

  /** The error for a branch that the repository does not have. */
  #unknownBranch(): RepositoryError {
    return new RepositoryError(`The branch \`${this.#options.branch}\` was not found.`);
  }
}

/** Gives this work a new folder, which no other user can write in, and deletes it once the work ends. */
async function withFolder<Result>(work: (folder: string) => Promise<Result>): Promise<Result> {
  const folder = await mkdtemp(join(tmpdir(), FOLDER_PREFIX));
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Runs Git until it ends or the signal kills it, with the programs it started; rejects without Git. */
function runGit(
  args: string[],
  folder: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  input: string,
): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    // Its own group: Git leaves the network to another program, which must be killed too.
    const git = spawn("git", args, { cwd: folder, env, detached: true });
    const output: Buffer[] = [];
    const errors: Buffer[] = [];

    /** Kills Git and the programs it started, unless they have just ended. */
    function kill(): void {
      try {
        if (git.pid !== undefined) {
          process.kill(-git.pid, "SIGKILL");
        }
      } catch {
        // Nothing is left to kill.
      }
    }

    git.stdout.on("data", (chunk: Buffer) => output.push(chunk));
    git.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
    git.stdin.on("error", () => {
      // Git ended without reading its input: its exit code says why.
    });
    git.on("error", () => {
      signal.removeEventListener("abort", kill);
      reject(new RepositoryError(NO_GIT_MESSAGE));
    });
    git.on("close", (exitCode) => {
      signal.removeEventListener("abort", kill);
      resolve({
        exitCode,
        output: Buffer.concat(output),
        errors: Buffer.concat(errors).toString(),
      });
    });
    signal.addEventListener("abort", kill, { once: true });
    if (signal.aborted) {
      kill();
    }
    git.stdin.end(input);
  });
}

/** The entries of a listing of ls-tree. */
function parseTree(listing: string): TreeFile[] {
  const files: TreeFile[] = [];
  for (const entry of listing.split(ENTRY_END)) {
    const match = TREE_ENTRY.exec(entry);
    if (match !== null) {
      const [, mode = "", objectId = "", size = "", path = ""] = match;
      let kind: TreeFile["kind"] = TreeFileKind.file;
      if (mode === LINK_MODE) {
        kind = TreeFileKind.link;
      } else if (mode === SUBMODULE_MODE) {
        kind = TreeFileKind.submodule;
      }
      files.push({
        path,
        kind,
        isExecutable: mode === EXECUTABLE_MODE,
        size: Number.parseInt(size, 10) || 0,
        objectId,
      });
    }
  }
  return files;
}
