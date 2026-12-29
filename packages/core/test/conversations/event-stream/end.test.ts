import type { ConversationEvent } from "@jbwittner/shepod-common";
import { describe, expect, it, vi } from "vitest";

import { EventStream } from "../../../src/conversations/event-stream.ts";

/** An event to publish. */
const EVENT: ConversationEvent = {
  number: 1,
  at: "2026-12-21T00:00:00.000Z",
  turnId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  kind: "turn_started",
};

describe("EventStream.end", () => {
  it("tells the listeners of this conversation once, and leaves those of the others", () => {
    const stream = new EventStream();
    const ended = [1, 2].map(() => ({ onEvent: vi.fn(), onClose: vi.fn() }));
    const other = { onEvent: vi.fn(), onClose: vi.fn() };
    const unsubscribes = ended.map((listener) => stream.subscribe("a", listener));
    stream.subscribe("b", other);
    stream.end("a");
    stream.end("a");
    stream.publish("a", EVENT);
    stream.publish("b", EVENT);
    for (const listener of ended) {
      expect(listener.onClose).toHaveBeenCalledOnce();
      expect(listener.onEvent).not.toHaveBeenCalled();
    }
    expect(other.onClose).not.toHaveBeenCalled();
    expect(other.onEvent).toHaveBeenCalledOnce();
    // A browser that leaves afterwards changes nothing.
    for (const unsubscribe of unsubscribes) {
      unsubscribe();
    }
  });
});
