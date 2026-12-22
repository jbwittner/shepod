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

describe("EventStream.close", () => {
  it("tells every listener once, then gives nothing more", () => {
    const stream = new EventStream();
    const first = { onEvent: vi.fn(), onClose: vi.fn() };
    const second = { onEvent: vi.fn(), onClose: vi.fn() };
    stream.subscribe("a", first);
    stream.subscribe("b", second);
    stream.close();
    stream.close();
    stream.publish("a", EVENT);
    expect(first.onClose).toHaveBeenCalledOnce();
    expect(second.onClose).toHaveBeenCalledOnce();
    expect(first.onEvent).not.toHaveBeenCalled();
  });
});
