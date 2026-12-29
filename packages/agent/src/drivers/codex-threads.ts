import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { log } from "@jbwittner/shepod-common";
import { z } from "zod";

import { SHEPOD_FOLDER } from "../profile/profile-folder.ts";
import { describeError } from "../turns/describe-error.ts";

/** Folder of Shepod's that holds one file per conversation. */
const THREADS_FOLDER = "codex";

/** End of the name of a file that is being written: the next write of the conversation replaces it. */
const UNFINISHED_SUFFIX = ".new";

/** The system's code when there is no such file. */
const NO_FILE_CODE = "ENOENT";

/** The core's id of a conversation: nothing in it can lead out of a folder. */
const ConversationIdSchema = z.uuid();

/** The content of a file. */
const CodexThreadSchema = z.object({
  threadId: z.string().min(1),
  /** The digest of the folder's instructions that this thread was last given. */
  instructionsDigest: z.string().optional(),
});

/** What is kept of a conversation: Codex chooses the ids of its threads by itself. */
export type CodexThread = z.infer<typeof CodexThreadSchema>;

/** The thread of each conversation, on the agent's disk, so that a restart loses none. */
export class CodexThreads {
  readonly #folder: string;

  /** The threads of the agent that has this home folder. */
  constructor(home: string) {
    this.#folder = join(home, SHEPOD_FOLDER, THREADS_FOLDER);
  }

  /** The thread of this conversation; undefined when none is known, or when its file cannot be read. */
  read(conversationId: string): CodexThread | undefined {
    let thread: CodexThread | undefined;
    try {
      thread = CodexThreadSchema.parse(
        JSON.parse(readFileSync(this.#pathOf(conversationId), "utf8")),
      );
    } catch (error: unknown) {
      const isMissing = error instanceof Error && "code" in error && error.code === NO_FILE_CODE;
      if (!isMissing) {
        // Only the name: the message of a JSON error quotes the file.
        const { name } = describeError(error);
        log("warn", "the codex thread of a conversation cannot be read", {
          conversationId,
          error: name,
        });
      }
    }
    return thread;
  }

  /** Keeps the thread of this conversation; a failure is only logged, since the turn can go on. */
  write(conversationId: string, thread: CodexThread): void {
    try {
      const path = this.#pathOf(conversationId);
      const unfinishedPath = `${path}${UNFINISHED_SUFFIX}`;
      mkdirSync(this.#folder, { recursive: true });
      writeFileSync(unfinishedPath, JSON.stringify(thread));
      // A rename, so that a crash never leaves half a file.
      renameSync(unfinishedPath, path);
    } catch (error: unknown) {
      const { name, message } = describeError(error);
      log("error", "the codex thread of a conversation was not kept", {
        conversationId,
        error: name,
        reason: message,
      });
    }
  }

  /** Forgets the thread of this conversation, if one is known; throws when the disk refuses. */
  delete(conversationId: string): void {
    const path = this.#pathOf(conversationId);
    rmSync(`${path}${UNFINISHED_SUFFIX}`, { force: true });
    rmSync(path, { force: true });
  }

  /** The file of this conversation; throws when the id is not one of the core's. */
  #pathOf(conversationId: string): string {
    return join(this.#folder, `${ConversationIdSchema.parse(conversationId)}.json`);
  }
}

/** Says that Codex, which this agent no longer runs, keeps the thread of a deleted conversation, if any. */
export function logLeftThread(threads: CodexThreads, conversationId: string): void {
  if (threads.read(conversationId) !== undefined) {
    log("warn", "the codex thread of a deleted conversation stays: this agent does not run codex", {
      conversationId,
    });
  }
}
