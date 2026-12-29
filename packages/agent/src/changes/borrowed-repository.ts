import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { ChangesFailure, ComparedWith } from "@jbwittner/shepod-common";

import { ChangesError } from "./changes-error.ts";
import { type GitRun, type GitRunOptions, runGit } from "./run-git.ts";

/** Start of the names of the temporary folders. */
const FOLDER_PREFIX = "shepod-changes-";

/** Start of the names of the files that a split index refers to, beside it. */
const SHARED_INDEX_PREFIX = "sharedindex.";

/** Exit code of Git when what was asked does not exist. */
const NOTHING_EXIT_CODE = 1;

/** Exit code of Git when all went well. */
const SUCCESS_EXIT_CODE = 0;

/** What Git ends its answers with. */
const LINE_END = "\n";

/** The reference that names the main branch of origin, when the clone knows it. */
const ORIGIN_HEAD = "refs/remotes/origin/HEAD";

/** The branches of origin to compare with when no reference names the main one, the first that exists. */
const ORIGIN_BRANCHES = ["origin/main", "origin/master"];

/** From this size on, a file is taken for a binary one: comparing it would need too much memory. */
const LARGE_FILE_SETTING = "core.bigFileThreshold=5m";

/** Milliseconds in a second: Node takes the dates of a file in seconds. */
const SECOND_MS = 1000;

/** What the files of a repository are compared with. */
export type Comparison = {
  /** The commit or the tree to compare with. */
  reference: string;
  /** The last commit; undefined when there is none yet. */
  head: string | undefined;
  /** Undefined when no branch is checked out. */
  branch: string | undefined;
  /** The branch of origin; undefined when there is none. */
  base: string | undefined;
  comparedWith: (typeof ComparedWith)[keyof typeof ComparedWith];
};

/** A repository read through a Git folder of ours, whose configuration names no program. */
export type BorrowedRepository = {
  /** Our Git folder. */
  gitDirectory: string;
  comparison: Comparison;
  /** Runs Git in our folder, on the files of the repository; rejects when it fails. */
  git: (args: readonly string[], options?: Omit<GitRunOptions, "signal">) => Promise<GitRun>;
  /**
   * Runs Git in the repository's own folder, whatever its exit code: only for a command that reads
   * references and commits, since one that reads the files could run a program.
   */
  gitOfOwner: (args: readonly string[]) => Promise<GitRun>;
};

/**
 * Lends a repository for this work, through a temporary Git folder that borrows its objects and copies its
 * index: the programs that its own configuration names are unknown there. Rejects with a ChangesError.
 */
export async function withBorrowedRepository<Result>(
  folder: string,
  signal: AbortSignal,
  work: (repository: BorrowedRepository) => Promise<Result>,
): Promise<Result> {
  // Always named: Git would otherwise go up to a parent repository when this one is broken.
  const source = ["--no-pager", "--git-dir", join(folder, ".git")];
  const gitDirectory = await mkdtemp(join(tmpdir(), FOLDER_PREFIX));
  let result: Result;
  try {
    /** The path that the repository gives to this part of its Git folder. */
    async function pathOf(part: string): Promise<string> {
      const args = ["rev-parse", "--path-format=absolute", "--git-path", part];
      return answerOf(await runSuccessfully([...source, ...args], { signal }));
    }

    const format = answerOf(
      await runSuccessfully([...source, "rev-parse", "--show-object-format"], { signal }),
    );
    const init = ["init", "--quiet", "--bare", "--template=", `--object-format=${format}`];
    await runSuccessfully([...init, gitDirectory], { signal });

    // Through a link, since the file of the alternates cannot hold any path.
    const objects = join(gitDirectory, "borrowed-objects");
    await symlink(await pathOf("objects"), objects);
    await mkdir(join(gitDirectory, "objects/info"), { recursive: true });
    await writeFile(join(gitDirectory, "objects/info/alternates"), objects + LINE_END);
    await mkdir(join(gitDirectory, "info"), { recursive: true });
    await copyIfPresent(await pathOf("info/exclude"), join(gitDirectory, "info/exclude"));
    await copyIndex(await pathOf("index"), gitDirectory);

    const ours = ["--no-pager", "-c", LARGE_FILE_SETTING, "-C", folder];
    ours.push("--git-dir", gitDirectory, "--work-tree", folder);
    result = await work({
      gitDirectory,
      comparison: await compare(source, gitDirectory, signal),
      git: (args, options) => runSuccessfully([...ours, ...args], { ...options, signal }),
      gitOfOwner: (args) => runGit([...source, ...args], { signal }),
    });
  } finally {
    await rm(gitDirectory, { recursive: true, force: true });
  }
  return result;
}

/** Finds what to compare the files with: these commands read references and commits, never a file. */
async function compare(
  source: readonly string[],
  gitDirectory: string,
  signal: AbortSignal,
): Promise<Comparison> {
  /** What Git answers about the repository; undefined when it does not exist. */
  async function ask(...args: string[]): Promise<string | undefined> {
    const run = await runGit([...source, ...args], { signal });
    let answer: string | undefined;
    if (run.exitCode === SUCCESS_EXIT_CODE) {
      answer = answerOf(run);
    } else if (run.exitCode !== NOTHING_EXIT_CODE) {
      throw new ChangesError(ChangesFailure.unreadable);
    }
    return answer;
  }

  const head = await ask("rev-parse", "--verify", "--quiet", "HEAD");
  const branch = await ask("symbolic-ref", "--quiet", "--short", "HEAD");
  const candidates = [...ORIGIN_BRANCHES];
  const mainBranch = await ask("symbolic-ref", "--quiet", "--short", ORIGIN_HEAD);
  if (mainBranch !== undefined) {
    candidates.unshift(mainBranch);
  }
  let base: string | undefined;
  let baseCommit: string | undefined;
  for (const candidate of candidates) {
    if (baseCommit === undefined) {
      baseCommit = await ask("rev-parse", "--verify", "--quiet", `refs/remotes/${candidate}`);
      if (baseCommit !== undefined) {
        base = candidate;
      }
    }
  }

  let comparison: Comparison;
  if (head === undefined) {
    const args = ["--git-dir", gitDirectory, "hash-object", "-t", "tree", "--stdin"];
    const emptyTree = answerOf(await runSuccessfully(args, { signal }));
    const comparedWith = ComparedWith.nothing;
    comparison = { reference: emptyTree, head, branch, base, comparedWith };
  } else if (baseCommit === undefined) {
    comparison = { reference: head, head, branch, base, comparedWith: ComparedWith.lastCommit };
  } else {
    const start = await ask("merge-base", head, baseCommit);
    if (start === undefined) {
      const comparedWith = ComparedWith.noCommonCommit;
      comparison = { reference: head, head, branch, base, comparedWith };
    } else {
      comparison = { reference: start, head, branch, base, comparedWith: ComparedWith.origin };
    }
  }
  return comparison;
}

/** Copies the index of a repository, and the files that it refers to; does nothing when there is none yet. */
async function copyIndex(index: string, gitDirectory: string): Promise<void> {
  const copy = join(gitDirectory, "index");
  // Before the copy: an index written meanwhile then seems older, which is safe.
  const modifiedAt = await modificationTime(index);
  if (modifiedAt !== undefined) {
    await copyIfPresent(index, copy);
    const folder = dirname(index);
    for (const name of await readdir(folder)) {
      if (name.startsWith(SHARED_INDEX_PREFIX)) {
        await copyIfPresent(join(folder, name), join(gitDirectory, basename(name)));
      }
    }
    // Git compares this date with those of the files, to doubt a file changed right after the index.
    const seconds = Math.floor(modifiedAt) / SECOND_MS;
    await utimes(copy, seconds, seconds);
  }
}

/** When this file was last written, in milliseconds; undefined when it does not exist. */
async function modificationTime(path: string): Promise<number | undefined> {
  let time: number | undefined;
  try {
    time = (await stat(path)).mtimeMs;
  } catch (error: unknown) {
    throwUnlessMissing(error);
  }
  return time;
}

/** Copies this file, unless it does not exist. */
async function copyIfPresent(from: string, to: string): Promise<void> {
  try {
    await copyFile(from, to);
  } catch (error: unknown) {
    throwUnlessMissing(error);
  }
}

/** Throws this error, unless it says that a file does not exist. */
function throwUnlessMissing(error: unknown): void {
  const isMissing = error instanceof Error && "code" in error && error.code === "ENOENT";
  if (!isMissing) {
    throw error;
  }
}

/** Runs Git, and rejects when it fails; an output that was cut is not a failure. */
async function runSuccessfully(args: readonly string[], options: GitRunOptions): Promise<GitRun> {
  const run = await runGit(args, options);
  const hasFailed = run.exitCode !== SUCCESS_EXIT_CODE && !run.isCut;
  if (hasFailed) {
    throw new ChangesError(ChangesFailure.unreadable);
  }
  return run;
}

/** The answer of Git without the line break that ends it: a path may hold others. */
function answerOf(run: GitRun): string {
  let answer = run.output.toString();
  if (answer.endsWith(LINE_END)) {
    answer = answer.slice(0, -LINE_END.length);
  }
  return answer;
}
