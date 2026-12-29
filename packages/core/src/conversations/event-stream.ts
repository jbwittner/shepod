import { type ConversationEvent, log } from "@jbwittner/shepod-common";
import { Injectable, type OnModuleDestroy } from "@nestjs/common";

/** Who follows a conversation: a browser's stream. */
export type EventListener = {
  /** Receives each event of the conversation, once it is stored. */
  onEvent(event: ConversationEvent): void;
  /** Called once when the conversation is deleted, or the core shuts down: nothing more will come. */
  onClose(): void;
};

/** Gives the stored events of each conversation to those who follow it now; it remembers none. */
@Injectable()
export class EventStream implements OnModuleDestroy {
  readonly #listeners = new Map<string, Set<EventListener>>();
  #isClosed = false;

  /** Gives a stored event to the listeners of its conversation; one that throws does not stop the others. */
  publish(conversationId: string, event: ConversationEvent): void {
    for (const listener of this.#listeners.get(conversationId) ?? []) {
      try {
        listener.onEvent(event);
      } catch {
        // Without the error's message, which could quote the event.
        log("warn", "an event could not be given to a listener", { conversationId });
      }
    }
  }

  /** Follows a conversation until the returned function is called; after close(), closes the listener at once. */
  subscribe(conversationId: string, listener: EventListener): () => void {
    if (this.#isClosed) {
      listener.onClose();
    } else {
      const listeners = this.#listeners.get(conversationId) ?? new Set<EventListener>();
      listeners.add(listener);
      this.#listeners.set(conversationId, listeners);
    }
    return () => {
      this.#unsubscribe(conversationId, listener);
    };
  }

  /** Tells the listeners of a conversation that was deleted that nothing more will come, and forgets them. */
  end(conversationId: string): void {
    const closing = [...(this.#listeners.get(conversationId) ?? [])];
    this.#listeners.delete(conversationId);
    for (const listener of closing) {
      listener.onClose();
    }
  }

  /** Nest's first shutdown step: the browsers' streams end before the HTTP server waits for them. */
  onModuleDestroy(): void {
    this.close();
  }

  /** Tells every listener that nothing more will come, and forgets them. */
  close(): void {
    this.#isClosed = true;
    const closing = [...this.#listeners.values()].flatMap((listeners) => [...listeners]);
    this.#listeners.clear();
    for (const listener of closing) {
      listener.onClose();
    }
  }

  /** Forgets this listener, and the conversation once nobody follows it. */
  #unsubscribe(conversationId: string, listener: EventListener): void {
    const listeners = this.#listeners.get(conversationId);
    listeners?.delete(listener);
    if (listeners?.size === 0) {
      this.#listeners.delete(conversationId);
    }
  }
}
