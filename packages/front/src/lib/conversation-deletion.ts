import type { Loss } from "@jbwittner/shepod-common";

import { readLoss } from "./changes.ts";
import { deleteConversation } from "./conversations.ts";
import type { Fetcher } from "./session.ts";

/** What the dialog shows of the deletion of a conversation. */
export type DeletionView = {
  isChecking: boolean;
  /** What would be lost; undefined until it is known, and when it cannot be. */
  loss: Loss | undefined;
  /** Why nothing says what would be lost, in words for the user. */
  problem: string | undefined;
  isDeleting: boolean;
  /** Why the last deletion failed, in words for the user. */
  refusal: string | undefined;
};

/** The view before the first check. */
export const UNCHECKED_DELETION: DeletionView = {
  isChecking: false,
  loss: undefined,
  problem: undefined,
  isDeleting: false,
  refusal: undefined,
};

/** What a deletion needs, and whom it tells what to show. */
export type ConversationDeletionOptions = {
  conversationId: string;
  fetcher: Fetcher;
  onChange: (view: DeletionView) => void;
};

/** Whether the check ended, with or without an answer: before that, the user has nothing to decide on. */
export function isCheckEnded(view: DeletionView): boolean {
  return view.loss !== undefined || view.problem !== undefined;
}

/** Deletes a conversation, once the user could read what would be lost. */
export class ConversationDeletion {
  private readonly options: ConversationDeletionOptions;
  private view: DeletionView = UNCHECKED_DELETION;
  /** The number of the last check: the answer of a former one is late. */
  private lastCheck = 0;

  /** A deletion that has checked nothing yet. */
  constructor(options: ConversationDeletionOptions) {
    this.options = options;
  }

  /** Asks what would be lost now, and forgets what was known before. Never throws. */
  async check(): Promise<void> {
    this.lastCheck += 1;
    const check = this.lastCheck;
    this.show({ ...UNCHECKED_DELETION, isChecking: true });
    const { conversationId, fetcher } = this.options;
    const result = await readLoss(conversationId, fetcher);
    if (check === this.lastCheck) {
      if (result.ok) {
        this.show({ ...UNCHECKED_DELETION, loss: result.value });
      } else {
        this.show({ ...UNCHECKED_DELETION, problem: result.message });
      }
    }
  }

  /** Deletes the conversation, unless the check or a deletion is in progress; whether it is deleted. */
  async delete(): Promise<boolean> {
    let isDeleted = false;
    if (isCheckEnded(this.view) && !this.view.isDeleting) {
      this.show({ ...this.view, isDeleting: true, refusal: undefined });
      const { conversationId, fetcher } = this.options;
      const result = await deleteConversation(conversationId, fetcher);
      isDeleted = result.ok;
      const refusal = result.ok ? undefined : result.message;
      this.show({ ...this.view, isDeleting: false, refusal });
    }
    return isDeleted;
  }

  /** Shows this view from now on. */
  private show(view: DeletionView): void {
    this.view = view;
    this.options.onChange(view);
  }
}
