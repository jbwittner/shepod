import {
  type ConversationDeleted,
  DeletionResult,
  log,
  MessageType,
} from "@jbwittner/shepod-common";

import { attachmentFolder } from "../turns/attachment-folder.ts";
import { conversationFolder } from "../turns/conversation-folder.ts";
import { describeError } from "../turns/describe-error.ts";
import type { TurnRunner } from "../turns/turn-runner.ts";
import { removeFolder } from "./remove-folder.ts";

/** What keeps the session of a conversation outside of its folder. */
export type SessionKeeper = {
  /** Deletes the session of the conversation that ran in this folder; rejects when something stays. */
  deleteSession(conversationId: string, folder: string): Promise<void>;
};

/** What the remover needs. */
export type ConversationRemoverOptions = {
  /** The agent's disk, which holds the folders of the conversations. */
  home: string;
  turns: Pick<TurnRunner, "endConversation">;
  /** Those of every provider that this disk may have known. */
  sessions: readonly SessionKeeper[];
};

/** Removes from the disk what the agent keeps of a conversation, only for the ids that the core names. */
export class ConversationRemover {
  readonly #options: ConversationRemoverOptions;
  /** The removals in progress, by conversation. */
  readonly #removals = new Map<string, Promise<ConversationDeleted>>();

  /** A remover that waits for its first request. */
  constructor(options: ConversationRemoverOptions) {
    this.#options = options;
  }

  /** Removes the conversation, or joins its removal in progress; never rejects. */
  async delete(conversationId: string): Promise<ConversationDeleted> {
    let removal = this.#removals.get(conversationId);
    if (removal === undefined) {
      removal = this.#remove(conversationId).finally(() => {
        this.#removals.delete(conversationId);
      });
      this.#removals.set(conversationId, removal);
    }
    return removal;
  }

  /** Ends the turns, then removes the sessions and the folders: a step that fails prevents no other. */
  async #remove(conversationId: string): Promise<ConversationDeleted> {
    const { home, turns, sessions } = this.#options;
    const folder = conversationFolder(home, conversationId);
    const steps: (() => Promise<void>)[] = [
      () => turns.endConversation(conversationId),
      ...sessions.map((keeper) => () => keeper.deleteSession(conversationId, folder)),
      () => removeFolder(attachmentFolder(home, conversationId)),
      // Last: the sessions are found by the path of this folder.
      () => removeFolder(folder),
    ];
    let result: ConversationDeleted["result"] = DeletionResult.done;
    for (const step of steps) {
      try {
        await step();
      } catch (error: unknown) {
        result = DeletionResult.failed;
        // Without its message, which may name a file.
        const code = (error as NodeJS.ErrnoException).code ?? describeError(error).name;
        log("error", "a part of a deleted conversation stays on the disk", {
          conversationId,
          code,
        });
      }
    }
    return { type: MessageType.conversationDeleted, conversationId, result };
  }
}
