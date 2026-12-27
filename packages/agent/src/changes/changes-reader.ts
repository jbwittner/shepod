import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import {
  CHANGED_BRANCH_MAX_LENGTH,
  CHANGED_FILES_MAX,
  CHANGED_PATH_MAX_LENGTH,
  CHANGED_REPOSITORIES_MAX,
  type ChangedFile,
  type ChangedFileName,
  type ChangedRepository,
  ChangeKind,
  type ChangesAnswer,
  ChangesFailure,
  type ChangesRequest,
  type ChangesResult,
  ChangesResultKind,
  cutText,
  DIFF_TEXT_MAX_LENGTH,
  log,
  LOOSE_FILES_MAX,
  MessageType,
} from "@jbwittner/shepod-common";

import { TokenRedactor } from "../drivers/token-redactor.ts";
import { conversationFolder } from "../turns/conversation-folder.ts";
import { describeError } from "../turns/describe-error.ts";
import { type BorrowedRepository, withBorrowedRepository } from "./borrowed-repository.ts";
import { ChangesError } from "./changes-error.ts";
import { searchFolder } from "./search-folder.ts";

/** Longest time for one request, the wait for the previous ones included: the core waits a little longer. */
const DEFAULT_TIMEOUT_MS = 15_000;

/** Most bytes that the entries of a list take in JSON: the core refuses a message of 1 MiB. */
const LIST_MAX_BYTES = 700_000;

/** Most bytes read of a diff: more than what is given, so that a token is hidden before the cut. */
const DIFF_MAX_BYTES = 512 * 1024;

/** A line cut in the middle is given when it is longer than this: without it, the diff could be empty. */
const LONG_LINE_LENGTH = 2_000;

/** Between two names in the lists of Git: a name may hold a line break. */
const NAME_END = "\0";

/** Between two lines of a diff. */
const LINE_END = "\n";

/** What ends the name of a nested repository in the list of the files that Git does not follow. */
const FOLDER_END = "/";

/** Each byte is one character: a name that is not UTF-8 goes back to Git unchanged. */
const BYTES = "latin1";

/** The mode of a plain file: Git reads the real one on the disk. */
const FILE_MODE = "100644";

/** What starts an entry of the raw format, whose last field is a letter for the change. */
const RAW_START = ":";
const RAW_ADDED = "A";
const RAW_DELETED = "D";

/** What Git writes instead of the number of lines of a binary file. */
const NO_COUNT = "-";

/** How the files are compared: no program, no search for renames, and never inside a submodule. */
const DIFF_COMMAND = [
  "diff",
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--no-renames",
  "--ignore-submodules=all",
];

/** What the reader needs. */
export type ChangesReaderOptions = {
  /** The agent's disk, which holds the folders of the conversations. */
  home: string;
  /** The tokens that no answer may show, read for each request since they may change. */
  tokens: () => readonly string[];
  /** For the unit tests: a shorter time. */
  timeoutMs?: number;
};

/** Counts what still fits in one message. */
class Room {
  #bytes = LIST_MAX_BYTES;

  /** Takes the room of this value; false when it does not fit. */
  take(value: unknown): boolean {
    const size = Buffer.byteLength(JSON.stringify(value));
    const fits = size <= this.#bytes;
    if (fits) {
      this.#bytes -= size;
    }
    return fits;
  }
}

/** Says what changed in the folder of a conversation, one request at a time. Nothing is changed nor kept. */
export class ChangesReader {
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
  async answer(request: ChangesRequest): Promise<ChangesAnswer> {
    // From now: the time spent waiting counts too.
    const signal = AbortSignal.timeout(this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const read = this.#lastRead.then(() => this.#read(request, signal));
    this.#lastRead = read;
    const { requestId } = request;
    return { type: MessageType.changesAnswer, requestId, result: await read };
  }

  /** Reads what is asked; a failure when it cannot. */
  async #read(request: ChangesRequest, signal: AbortSignal): Promise<ChangesResult> {
    const folder = conversationFolder(this.#options.home, request.conversationId);
    let result: ChangesResult;
    try {
      if (request.file === undefined) {
        result = await this.#list(folder, signal);
      } else {
        result = await this.#diff(folder, request.file, signal);
      }
    } catch (error: unknown) {
      if (error instanceof ChangesError) {
        result = { kind: ChangesResultKind.failed, reason: error.reason };
      } else {
        // Without its message, which may name a file.
        log("error", "the changes could not be read", { error: describeError(error).name });
        result = { kind: ChangesResultKind.failed, reason: ChangesFailure.unreadable };
      }
    }
    return result;
  }

  /** Lists the repositories of the folder with their changed files, and the files outside of them. */
  async #list(folder: string, signal: AbortSignal): Promise<ChangesResult> {
    const { repositories, looseFiles, isCut } = await searchFolder(folder);
    const room = new Room();
    const listed: ChangedRepository[] = [];
    let fileCount = 0;
    const paths = repositories.sort();
    for (const path of paths.slice(0, CHANGED_REPOSITORIES_MAX)) {
      let repository: ChangedRepository;
      try {
        repository = await withBorrowedRepository(join(folder, path), signal, (borrowed) =>
          readChanges(path, borrowed),
        );
      } catch (error: unknown) {
        const isOnlyThisOne =
          error instanceof ChangesError && error.reason === ChangesFailure.unreadable;
        if (!isOnlyThisOne) {
          throw error;
        }
        repository = { path, files: [], omittedFiles: 0 };
      }
      const { files, ...rest } = this.#redacted(repository);
      const fits = path.length <= CHANGED_PATH_MAX_LENGTH && room.take(rest);
      if (fits) {
        const kept: ChangedFile[] = [];
        for (const file of files) {
          const isKept =
            fileCount < CHANGED_FILES_MAX &&
            file.path.length <= CHANGED_PATH_MAX_LENGTH &&
            room.take(file);
          if (isKept) {
            kept.push(file);
            fileCount += 1;
          }
        }
        const omittedFiles = rest.omittedFiles + files.length - kept.length;
        listed.push({ ...rest, files: kept, omittedFiles });
      }
    }
    const listedFiles: string[] = [];
    for (const path of looseFiles) {
      const shown = this.#redactor.redact(path);
      const isKept =
        listedFiles.length < LOOSE_FILES_MAX &&
        shown.length <= CHANGED_PATH_MAX_LENGTH &&
        room.take(shown);
      if (isKept) {
        listedFiles.push(shown);
      }
    }
    return {
      kind: ChangesResultKind.list,
      repositories: listed,
      omittedRepositories: paths.length - listed.length,
      looseFiles: listedFiles,
      omittedLooseFiles: looseFiles.length - listedFiles.length,
      isSearchCut: isCut,
    };
  }

  /** The diff of one file, cut when it is too long; "" when the file does not differ. */
  async #diff(
    folder: string,
    { repository, path }: ChangedFileName,
    signal: AbortSignal,
  ): Promise<ChangesResult> {
    const { repositories } = await searchFolder(folder);
    // Only what the search found: a path made by hand could lead out of the folder.
    const isKnown = repositories.includes(repository) && !path.includes(NAME_END);
    if (!isKnown) {
      throw new ChangesError(ChangesFailure.notFound);
    }
    const run = await withBorrowedRepository(
      join(folder, repository),
      signal,
      async ({ git, comparison }) => {
        const listed = await git([...UNFOLLOWED_COMMAND, "--", path]);
        const name = Buffer.from(path).toString(BYTES);
        await follow(
          namesOf(listed.output).filter((found) => found === name),
          git,
        );
        const command = [...DIFF_COMMAND, comparison.reference, "--", path];
        return git(command, { maxBytes: DIFF_MAX_BYTES });
      },
    );
    // Masked first: a color, or the cut, in the middle of a token would hide it from the redactor.
    const whole = this.#redactor.redact(stripVTControlCharacters(run.output.toString()));
    let text = cutText(whole, DIFF_TEXT_MAX_LENGTH);
    const isCut = run.isCut || text.length < whole.length;
    if (isCut) {
      const lineEnd = text.lastIndexOf(LINE_END);
      const isLineLong = text.length - lineEnd > LONG_LINE_LENGTH;
      if (!isLineLong) {
        text = text.slice(0, lineEnd);
      }
    }
    return { kind: ChangesResultKind.diff, text, isCut };
  }

  /** This repository without any token in its names. */
  #redacted(repository: ChangedRepository): ChangedRepository {
    const redacted: ChangedRepository = {
      ...repository,
      path: this.#redactor.redact(repository.path),
      files: repository.files.map((file) => ({
        ...file,
        path: this.#redactor.redact(file.path),
      })),
    };
    if (repository.branch !== undefined) {
      redacted.branch = this.#redactor.redact(repository.branch);
    }
    if (repository.base !== undefined) {
      redacted.base = this.#redactor.redact(repository.base);
    }
    return redacted;
  }
}

/** Lists the files that Git does not follow, without those that it ignores. */
const UNFOLLOWED_COMMAND = ["ls-files", "-z", "--others", "--exclude-standard"];

/** The files of this repository that differ from what it is compared with, by path. */
async function readChanges(
  path: string,
  { git, comparison }: BorrowedRepository,
): Promise<ChangedRepository> {
  const unfollowed = namesOf((await git(UNFOLLOWED_COMMAND)).output);
  const followed = unfollowed.slice(0, CHANGED_FILES_MAX);
  await follow(followed, git);
  const { reference, head, branch, base, comparedWith } = comparison;
  const differences = await git([...DIFF_COMMAND, "--raw", "--numstat", "-z", reference]);
  let uncommitted: Set<string> | undefined;
  const hasCommits = head !== undefined && head !== reference;
  if (hasCommits) {
    const names = await git([...DIFF_COMMAND, "--name-only", "-z", head]);
    uncommitted = new Set(namesOf(names.output));
  }
  const files = parseDifferences(differences.output, uncommitted);
  const omittedFiles = unfollowed.length - followed.length;
  const repository: ChangedRepository = { path, comparedWith, files, omittedFiles };
  if (branch !== undefined) {
    repository.branch = cutText(branch, CHANGED_BRANCH_MAX_LENGTH);
  }
  if (base !== undefined) {
    repository.base = cutText(base, CHANGED_BRANCH_MAX_LENGTH);
  }
  return repository;
}

/** Adds these files to our copy of the index, as empty ones: Git then compares them with the disk. */
async function follow(names: readonly string[], git: BorrowedRepository["git"]): Promise<void> {
  if (names.length > 0) {
    const emptyFile = (await git(["hash-object", "--stdin"])).output.toString().trim();
    const entries = names.map((name) => `${FILE_MODE} ${emptyFile}\t${name}${NAME_END}`);
    const input = Buffer.from(entries.join(""), BYTES);
    await git(["update-index", "-z", "--index-info"], { input });
  }
}

/** The names of a list of Git, each byte as one character; without the nested repositories. */
function namesOf(output: Buffer): string[] {
  const names = output.toString(BYTES).split(NAME_END);
  return names.filter((name) => name !== "" && !name.endsWith(FOLDER_END));
}

/** Reads the raw list, then the numbers of lines, both of the same files; undefined: all are uncommitted. */
function parseDifferences(output: Buffer, uncommitted: Set<string> | undefined): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  const fields = output.toString(BYTES).split(NAME_END);
  let position = 0;
  while (position < fields.length) {
    const field = fields[position] ?? "";
    if (field.startsWith(RAW_START)) {
      position += 1;
      const name = fields[position] ?? "";
      let kind: ChangedFile["kind"] = ChangeKind.modified;
      if (field.endsWith(RAW_ADDED)) {
        kind = ChangeKind.added;
      } else if (field.endsWith(RAW_DELETED)) {
        kind = ChangeKind.deleted;
      }
      const isUncommitted = uncommitted === undefined || uncommitted.has(name);
      const path = Buffer.from(name, BYTES).toString();
      files.set(name, { path, kind, isUncommitted });
    } else if (field !== "") {
      const [added = "", deleted = "", ...rest] = field.split("\t");
      const file = files.get(rest.join("\t"));
      const isCounted = added !== NO_COUNT;
      if (file !== undefined && isCounted) {
        file.lines = { added: Number(added), deleted: Number(deleted) };
      }
    }
    position += 1;
  }
  return [...files.values()];
}
