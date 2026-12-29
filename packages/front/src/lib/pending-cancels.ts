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

/** A stop that this tab asked for, which gives back the texts of the messages that it cancels. */
export type PendingStop = {
  /** The turn to stop. */
  readonly turnId: string;
  /** The number of the last event followed: those up to it, replayed, give nothing back. */
  lastNumber: number;
  /** How many times it was asked for, without those that the core denied: it may have taken the others. */
  askedCount: number;
};

/** The events that end a turn, after which its stop cancels nothing more. */
const END_KINDS: readonly string[] = [
  ConversationEventKind.turnCompleted,
  ConversationEventKind.turnStopped,
  ConversationEventKind.turnFailed,
];

/**
 * The cancels and the stops that this tab asked for, whatever conversation is on screen. The text of a
 * message is wanted once: by the core's answer or by the event, in the first page that gets one.
 */
export class PendingCancels {
  /** By the id of the message's turn. */
  private readonly entries = new Map<string, PendingCancel>();
  /** By the id of the turn to stop. */
  private readonly stops = new Map<string, PendingStop>();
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
      const isNotWaiting = failure === CancelFailure.notWaiting;
      const mayBeCancelled = isUnclear || (isNotWaiting && asked.isInDoubt);
      // A stop of this tab may have come first: its event must not give back a removed message.
      const isRemoval = isNotWaiting && !asked.isEdit;
      if (mayBeCancelled || isRemoval) {
        asked.isAwaited = false;
        asked.isInDoubt = mayBeCancelled;
      } else {
        this.entries.delete(asked.turnId);
      }
      this.tell();
    }
  }

  /** Records the stop of this turn, asked by a page that has received the events up to this number. */
  askStop(turnId: string, receivedNumber: number): PendingStop {
    // A page opened again may not have received yet what another one gave back.
    const stop = this.stops.get(turnId) ?? { turnId, lastNumber: 0, askedCount: 0 };
    stop.lastNumber = Math.max(receivedNumber, stop.lastNumber);
    stop.askedCount += 1;
    this.stops.set(turnId, stop);
    return stop;
  }

  /** The core did not take this stop: that of another tab gives nothing back here, unless this one asked before. */
  denyStop(asked: PendingStop): void {
    asked.askedCount -= 1;
    if (asked.askedCount === 0 && this.stops.get(asked.turnId) === asked) {
      this.stops.delete(asked.turnId);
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
    if (isCancelled && event.stopOf !== undefined) {
      // A stop gives its texts back to the tab that asked for it, but not one that was removed there.
      isTextDue = this.isNewForStop(event.stopOf, event.number) && entry?.isTextWanted !== false;
    } else if (isCancelled) {
      isTextDue = entry?.isTextWanted === true;
    }
    if (entry !== undefined && isOver) {
      this.entries.delete(event.turnId);
      this.tell();
    }
    if (END_KINDS.includes(event.kind)) {
      this.stops.delete(event.turnId);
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

  /** Forgets every cancel and every stop, on a sign-out: what comes later gives nothing back. */
  clear(): void {
    this.entries.clear();
    this.stops.clear();
    this.tell();
  }

  /** Whether this tab asked to stop this turn, and follows the event of this number for the first time. */
  private isNewForStop(turnId: string, number: number): boolean {
    let isNew = false;
    const stop = this.stops.get(turnId);
    if (stop !== undefined && number > stop.lastNumber) {
      isNew = true;
      stop.lastNumber = number;
    }
    return isNew;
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
