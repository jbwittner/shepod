import { join } from "node:path";

import {
  CHANGED_PATH_MAX_LENGTH,
  CHANGED_REPOSITORIES_MAX,
  ChangesFailure,
  type LossAnswer,
  type LossRequest,
  type LossResult,
  LossResultKind,
  type LostRepository,
  MessageType,
} from "@jbwittner/shepod-common";

import { TokenRedactor } from "../drivers/token-redactor.ts";
import { conversationFolder } from "../turns/conversation-folder.ts";
import { type BorrowedRepository, withBorrowedRepository } from "./borrowed-repository.ts";
import { ChangesError, changesFailureOf, isOnlyUnreadable } from "./changes-error.ts";
import { type ChangesReaderOptions, DEFAULT_TIMEOUT_MS } from "./changes-reader.ts";
import { DIFF_COMMAND, namesOf, UNFOLLOWED_COMMAND } from "./repository-files.ts";
import { searchFolder } from "./search-folder.ts";

/** Exit code of Git when all went well. */
const SUCCESS_EXIT_CODE = 0;

/** The reference that holds the stashes; it does not exist without any. */
const STASHES = "refs/stash";

/** Says what the folder of a conversation holds that exists nowhere else, one request at a time. */
export class LossReader {
  readonly #options: ChangesReaderOptions;
  readonly #redactor: TokenRedactor;
  /** Resolved once the requests received so far have their answer. */
  #lastRead: Promise<unknown> = Promise.resolve();

  /** A reader that waits for its first request. */
  constructor(options: ChangesReaderOptions) {
    this.#options = options;
    this.#redactor = new TokenRedactor(options.tokens, { isAnyJwtHidden: true });
  }

  /** The answer to this request, which may be a failure; never rejects. */
  async answer({ requestId, conversationId }: LossRequest): Promise<LossAnswer> {
    // From now: the time spent waiting counts too.
    const signal = AbortSignal.timeout(this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const read = this.#lastRead.then(() => this.#read(conversationId, signal));
    this.#lastRead = read;
    return { type: MessageType.lossAnswer, requestId, result: await read };
  }

  /** Counts what would be lost; a failure when it cannot. */
  async #read(conversationId: string, signal: AbortSignal): Promise<LossResult> {
    let result: LossResult;
    try {
      result = await this.#count(conversationFolder(this.#options.home, conversationId), signal);
    } catch (error: unknown) {
      result = { kind: LossResultKind.failed, reason: changesFailureOf(error) };
    }
    return result;
  }

  /** Counts what each repository of the folder would lose, and the files outside of them. */
  async #count(folder: string, signal: AbortSignal): Promise<LossResult> {
    const { repositories, looseFiles, isCut, hasUnreadFolder } = await searchFolder(folder);
    const listed: LostRepository[] = [];
    for (const path of repositories.sort()) {
      const shown = this.#redactor.redact(path);
      const isListed =
        listed.length < CHANGED_REPOSITORIES_MAX && shown.length <= CHANGED_PATH_MAX_LENGTH;
      if (isListed) {
        listed.push(await readRepository(join(folder, path), shown, signal));
      }
    }
    return {
      kind: LossResultKind.loss,
      repositories: listed,
      omittedRepositories: repositories.length - listed.length,
      looseFiles: looseFiles.length,
      isSearchCut: isCut || hasUnreadFolder,
    };
  }
}

/** What would be lost with the repository of this folder; without counts when it cannot be read. */
async function readRepository(
  folder: string,
  path: string,
  signal: AbortSignal,
): Promise<LostRepository> {
  const repository: LostRepository = { path };
  try {
    repository.counts = await withBorrowedRepository(folder, signal, readCounts);
  } catch (error: unknown) {
    if (!isOnlyUnreadable(error)) {
      throw error;
    }
  }
  return repository;
}

/** Counts what exists only in this repository. */
async function readCounts({
  git,
  gitOfOwner,
  comparison,
}: BorrowedRepository): Promise<NonNullable<LostRepository["counts"]>> {
  const { head, reference } = comparison;
  const unfollowed = await git(UNFOLLOWED_COMMAND);
  // Without a commit, the reference is the empty tree.
  const changed = await git([...DIFF_COMMAND, "--name-only", "-z", head ?? reference]);
  // A file out of the index but still on the disk is in both lists.
  const uncommitted = new Set([...namesOf(unfollowed.output), ...namesOf(changed.output)]);

  const commits = ["--branches", "--not", "--remotes"];
  if (head !== undefined) {
    commits.unshift("HEAD");
  }
  const unpushedCommits = await countCommits(gitOfOwner, commits);
  let stashes = 0;
  const stash = await gitOfOwner(["rev-parse", "--verify", "--quiet", STASHES]);
  if (stash.exitCode === SUCCESS_EXIT_CODE) {
    stashes = await countCommits(gitOfOwner, ["--walk-reflogs", STASHES]);
  }
  return { uncommittedFiles: uncommitted.size, unpushedCommits, stashes };
}

/** How many commits this selection gives. */
async function countCommits(
  gitOfOwner: BorrowedRepository["gitOfOwner"],
  selection: readonly string[],
): Promise<number> {
  const run = await gitOfOwner(["rev-list", "--count", ...selection]);
  const count = Number.parseInt(run.output.toString(), 10);
  const isCounted = run.exitCode === SUCCESS_EXIT_CODE && Number.isSafeInteger(count);
  if (!isCounted) {
    throw new ChangesError(ChangesFailure.unreadable);
  }
  return count;
}
