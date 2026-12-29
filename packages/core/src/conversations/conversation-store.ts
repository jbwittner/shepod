import type {
  AgentEvent,
  CommandDetails,
  Conversation,
  ConversationEvent,
  Question,
  TurnAttachment,
} from "@jbwittner/shepod-common";

/** A conversation to create, with its first message, which waits as a turn. */
export type NewConversation = {
  id: string;
  agent: string;
  title: string;
  turnId: string;
  text: string;
  /** The chosen model; absent for the agent's default. */
  model?: string;
  /** The ids of its files, each one once; absent without any. */
  attachments?: string[];
};

/** A stored conversation, and the event of its first message. */
export type CreatedConversation = { conversation: Conversation; event: ConversationEvent };

/** A turn that just turned running: what its agent needs, and the event that says so. */
export type StartedTurn = {
  turnId: string;
  text: string;
  /** True when an earlier turn of the conversation completed. */
  hasHistory: boolean;
  /** The model chosen for this message; absent for the agent's default. */
  model?: string;
  /** The files of the message; absent without any. */
  attachments?: TurnAttachment[];
  event: ConversationEvent;
};

/** The message that waits first in a conversation, with the model chosen for it, if any. */
export type QueuedTurn = { turnId: string; model?: string };

/** What append() answers for an event of the agent that was stored already, by its number. */
export const ALREADY_STORED = "already_stored";

/** The stored event; undefined when its turn is not running. */
export type AppendResult = ConversationEvent | typeof ALREADY_STORED | undefined;

/** A question that waits for the user's reply. */
export type StoredQuestion = { questionId: string; questions: Question[] };

/** A turn that was running when the store opened: its agent may still be at work. */
export type UnfinishedTurn = {
  turnId: string;
  /** The number of its last event stored, 0 for none. */
  lastSequence: number;
  isStopRequested: boolean;
  /** The process of the agent that it was given to; absent when that was not known. */
  instanceId?: string;
  /** When it was given; absent for a turn of a version that did not store it. */
  startedAt?: Date;
  /** Its open question; absent when it asks nothing. */
  question?: StoredQuestion;
};

/** A conversation with a turn that runs, messages that wait, or both. */
export type UnfinishedConversation = {
  id: string;
  agent: string;
  /** The number of its last event. */
  lastNumber: number;
  /** Absent when it has only messages that wait. */
  running?: UnfinishedTurn;
};

/** A deleted conversation that its agent still has, as far as the core knows. */
export type PendingDeletion = { conversationId: string; agent: string };

/** The store cannot be used now. It carries a code only: a message could quote a URL or a text. */
export class StoreUnavailableError extends Error {
  readonly code: string;
  /** True when the database may have committed the write all the same: its COMMIT was sent. */
  readonly mayBeStored: boolean;

  /** An error with this Postgres or network code. */
  constructor(code: string, mayBeStored: boolean) {
    super(`the conversation store is unavailable (${code})`);
    this.name = "StoreUnavailableError";
    this.code = code;
    this.mayBeStored = mayBeStored;
  }
}

/**
 * Conversations, their turns and their numbered events. Every method rejects with
 * StoreUnavailableError while the store cannot be used; a write may still have been committed.
 */
export abstract class ConversationStore {
  /**
   * Calls this listener each time the store opens, with what the last run left unfinished, before
   * anybody can write. To register before the opening.
   */
  abstract onOpen(listener: (unfinished: UnfinishedConversation[]) => void): void;

  /** Calls this listener before the store closes, which waits for it: what it still writes is stored. */
  abstract onClosing(listener: () => Promise<void>): void;

  /**
   * Creates a conversation with its first message, as a turn that waits, and gives it the files that this
   * names. Rejects with AttachmentsRefusedError, and stores nothing, when it cannot have them.
   */
  abstract create(input: NewConversation): Promise<CreatedConversation>;

  /** The most recently active conversations, newest first, within the contract's limit. */
  abstract list(): Promise<Conversation[]>;

  /** The conversation with this id; undefined when there is none. */
  abstract find(id: string): Promise<Conversation | undefined>;

  /**
   * Adds a message, as a turn that waits; its model, or none, becomes the conversation's. Its files, whose
   * ids it gives, are taken or refused as those of create(). Undefined, and nothing stored, when the
   * conversation does not exist.
   */
  abstract addTurn(
    conversationId: string,
    turnId: string,
    text: string,
    model?: string,
    attachments?: string[],
  ): Promise<ConversationEvent | undefined>;

  /**
   * Deletes a conversation with its turns and its events, and keeps that its agent has to do the same.
   * Gives this agent; undefined when the conversation does not exist.
   */
  abstract delete(conversationId: string): Promise<string | undefined>;

  /** The deletions that no agent confirmed, the oldest first. */
  abstract pendingDeletions(): Promise<PendingDeletion[]>;

  /** Forgets a deletion that this agent confirmed; does nothing when it is another one's. */
  abstract forgetDeletion(conversationId: string, agent: string): Promise<void>;

  /**
   * Marks the oldest queued turn running, with the commit of its configuration and the process of the
   * agent that gets it, if known; undefined when one runs already or none waits.
   */
  abstract startNextTurn(
    conversationId: string,
    commit?: string,
    instanceId?: string,
  ): Promise<StartedTurn | undefined>;

  /** Puts back in the queue a running turn that its agent never received; does nothing once it said something. */
  abstract requeue(conversationId: string, turnId: string): Promise<void>;

  /** The message that would start next; undefined when a turn runs or none waits. */
  abstract nextQueuedTurn(conversationId: string): Promise<QueuedTurn | undefined>;

  /**
   * Stores an event, once for each number its agent gave, absent for one of the core; a final one also
   * ends its turn.
   */
  abstract append(
    conversationId: string,
    turnId: string,
    event: AgentEvent,
    sequence?: number,
  ): Promise<AppendResult>;

  /** Keeps that the user asked to stop this turn; does nothing when it is not running. */
  abstract requestStop(conversationId: string, turnId: string): Promise<void>;

  /** Cancels a message that waits; undefined, and nothing stored, when this turn does not wait. */
  abstract cancelQueued(
    conversationId: string,
    turnId: string,
  ): Promise<ConversationEvent | undefined>;

  /** Cancels every message that waits, for the stop of this turn; gives their events, the newest message first. */
  abstract cancelWaiting(conversationId: string, stopOf: string): Promise<ConversationEvent[]>;

  /** Fails the queued and running turns of this conversation. */
  abstract failUnfinished(message: string, conversationId: string): Promise<ConversationEvent[]>;

  /** The events that follow this number, in order, at most this many. */
  abstract eventsAfter(
    conversationId: string,
    number: number,
    limit: number,
  ): Promise<ConversationEvent[]>;

  /**
   * What was kept of the command that starts with the event of this number, empty when nothing was;
   * undefined when this event starts no tool.
   */
  abstract commandDetails(
    conversationId: string,
    number: number,
  ): Promise<CommandDetails | undefined>;

  /** The number of the conversation's last event; 0 when it has none. */
  abstract lastEventNumber(conversationId: string): Promise<number>;
}
