import type { AgentEvent } from "@jbwittner/shepod-common";

/** An event, or what gives some once all those before it are handled. It must not throw. */
export type QueueEntry = AgentEvent | (() => Iterable<AgentEvent>);

/** The events of a turn, from the task that runs it to who reads them. */
export class EventQueue {
  #entries: QueueEntry[] = [];
  #hasEnded = false;
  /** Resolved when something was added since the last look. */
  #change = Promise.withResolvers<undefined>();

  /** Adds entries at the end; nobody may read them any more, which is harmless. */
  push(entries: QueueEntry[]): void {
    this.#entries.push(...entries);
    this.#change.resolve(undefined);
  }

  /** Says that no event will be added. */
  end(): void {
    this.#hasEnded = true;
    this.#change.resolve(undefined);
  }

  /** Gives the events as they come, until the end; calls each function in its turn. */
  async *read(): AsyncGenerator<AgentEvent> {
    while (!this.#hasEnded || this.#entries.length > 0) {
      await this.#change.promise;
      this.#change = Promise.withResolvers<undefined>();
      const entries = this.#entries;
      this.#entries = [];
      for (const entry of entries) {
        if (typeof entry === "function") {
          yield* entry();
        } else {
          yield entry;
        }
      }
    }
  }
}
