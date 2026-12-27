import { type ConversationEvent, ConversationEventKind } from "@jbwittner/shepod-common";

import { CancelFailure, type CancelFailureValue } from "./conversations.ts";

/** A message whose cancel is asked for, to edit it or to remove it. */
export type MessageCancel = { turnId: string; isEdit: boolean };

/** A cancel that this tab asked for; ask() gives it, and only its own answer may change it. */
export type PendingCancel = MessageCancel & {
  readonly conversationId: string;
  /** Whether the text is still to be given back. */
  isTextWanted: boolean;
  /** Whether its answer is awaited, or the event that follows an answer: the buttons refuse a click. */
  isAwaited: boolean;
  /** Whether an earlier answer was lost or unclear: the message may be cancelled already. */
  isInDoubt: boolean;
};

/**
 * The cancels that this tab asked for, whatever conversation is on screen. The text of an edited
 * message is wanted once: by the core's answer or by the event, in the first page that gets one.
 */
export class PendingCancels {
  /** By the id of the message's turn. */
  private readonly entries = new Map<string, PendingCancel>();
  private readonly listeners = new Set<() => void>();

  /** Records a cancel to ask the core for; undefined while another one of this message is awaited. */
  ask(conversationId: string, turnId: string, isEdit: boolean): PendingCancel | undefined {
    const previous = this.entries.get(turnId);
    let asked: PendingCancel | undefined;
    if (previous?.isAwaited !== true) {
      const isInDoubt = previous?.isInDoubt ?? false;
      asked = { conversationId, turnId, isEdit, isTextWanted: isEdit, isAwaited: true, isInDoubt };
      this.entries.set(turnId, asked);
      this.tell();
    }
    return asked;
  }

  /** The core has cancelled the message; gives whether its text is to be given back now. */
  confirm(asked: PendingCancel | undefined): boolean {
    let isTextDue = false;
    if (this.isHeld(asked)) {
      isTextDue = asked.isTextWanted;
      // The entry stays until the event, so that the buttons do not come back before it.
      asked.isTextWanted = false;
    }
    return isTextDue;
  }

  /** The core did not confirm: the buttons are free, and the wish stays only if the message may be cancelled. */
  refuse(asked: PendingCancel | undefined, failure: CancelFailureValue): void {
    if (this.isHeld(asked)) {
      const isUnclear = failure === CancelFailure.unclear;
      const mayBeCancelled = isUnclear || (failure === CancelFailure.notWaiting && asked.isInDoubt);
      if (mayBeCancelled) {
        asked.isAwaited = false;
        asked.isInDoubt = true;
      } else {
        this.entries.delete(asked.turnId);
      }
      this.tell();
    }
  }

  /** Follows what becomes of the messages, replays included; gives whether the text of this one is due now. */
  receive(event: ConversationEvent): boolean {
    let isTextDue = false;
    const entry = this.entries.get(event.turnId);
    const isCancelled = event.kind === ConversationEventKind.turnCancelled;
    const isMessage = event.kind === ConversationEventKind.userMessage;
    // Once the turn starts, an answer on its way still decides: the core may have queued it again.
    const isOver = isCancelled || (!isMessage && entry?.isAwaited === false);
    if (entry !== undefined && isOver) {
      // A stop gives its texts back to the tab that asked for it.
      isTextDue = isCancelled && event.stopOf === undefined && entry.isTextWanted;
      this.entries.delete(event.turnId);
      this.tell();
    }
    return isTextDue;
  }

  /** The messages of this conversation whose buttons refuse a click, in any page of this tab. */
  awaited(conversationId: string): MessageCancel[] {
    return [...this.entries.values()]
      .filter((entry) => entry.conversationId === conversationId && entry.isAwaited)
      .map(({ turnId, isEdit }) => ({ turnId, isEdit }));
  }

  /** Calls back after each change of the cancels, until the returned function is called. */
  follow(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Forgets every cancel, on a sign-out: an answer that comes later gives nothing back. */
  clear(): void {
    this.entries.clear();
    this.tell();
  }

  /** Whether this cancel is still the one recorded for its message. */
  private isHeld(asked: PendingCancel | undefined): asked is PendingCancel {
    return asked !== undefined && this.entries.get(asked.turnId) === asked;
  }

  /** Tells the pages that follow. */
  private tell(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

/** The cancels of this tab: one object, since an answer may come after its conversation was left. */
export const pendingCancels = new PendingCancels();
