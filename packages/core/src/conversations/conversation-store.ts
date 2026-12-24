import type { AgentEvent, Conversation, ConversationEvent } from "@jbwittner/shepod-common";

/** A conversation to create, with its first message, which waits as a turn. */
export type NewConversation = {
  id: string;
  agent: string;
  title: string;
  turnId: string;
  text: string;
  /** The chosen model; absent for the agent's default. */
  model?: string;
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
  event: ConversationEvent;
};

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
  /** Creates a conversation with its first message, as a turn that waits. */
  abstract create(input: NewConversation): Promise<CreatedConversation>;

  /** The most recently active conversations, newest first, within the contract's limit. */
  abstract list(): Promise<Conversation[]>;

  /** The conversation with this id; undefined when there is none. */
  abstract find(id: string): Promise<Conversation | undefined>;

  /** Adds a message, as a turn that waits; its model, or none, becomes the conversation's. */
  abstract addTurn(
    conversationId: string,
    turnId: string,
    text: string,
    model?: string,
  ): Promise<ConversationEvent>;

  /**
   * Marks the oldest queued turn running, with the commit of its configuration if it has one;
   * undefined when one runs already or none waits.
   */
  abstract startNextTurn(conversationId: string, commit?: string): Promise<StartedTurn | undefined>;

  /** Stores an event; a final one also ends its turn. Undefined when the turn is not running. */
  abstract append(
    conversationId: string,
    turnId: string,
    event: AgentEvent,
  ): Promise<ConversationEvent | undefined>;

  /** Fails the queued and running turns of one conversation, or of all of them. */
  abstract failUnfinished(message: string, conversationId?: string): Promise<ConversationEvent[]>;

  /** The events that follow this number, in order, at most this many. */
  abstract eventsAfter(
    conversationId: string,
    number: number,
    limit: number,
  ): Promise<ConversationEvent[]>;

  /** The number of the conversation's last event; 0 when it has none. */
  abstract lastEventNumber(conversationId: string): Promise<number>;
}
