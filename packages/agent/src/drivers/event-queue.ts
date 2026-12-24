import type { AgentEvent } from "@jbwittner/shepod-common";

/** The events of a turn, from the task that runs it to who reads them. */
export class EventQueue {
  #events: AgentEvent[] = [];
  #hasEnded = false;
  /** Resolved when something was added since the last look. */
  #change = Promise.withResolvers<undefined>();

  /** Adds events at the end; nobody may read them any more, which is harmless. */
  push(events: AgentEvent[]): void {
    this.#events.push(...events);
    this.#change.resolve(undefined);
  }

  /** Says that no event will be added. */
  end(): void {
    this.#hasEnded = true;
    this.#change.resolve(undefined);
  }

  /** Gives the events as they come, until the end. */
  async *read(): AsyncGenerator<AgentEvent> {
    while (!this.#hasEnded || this.#events.length > 0) {
      await this.#change.promise;
      this.#change = Promise.withResolvers<undefined>();
      const events = this.#events;
      this.#events = [];
      yield* events;
    }
  }
}
