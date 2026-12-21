import type { ConversationEvent } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EventStream } from "../../../src/conversations/event-stream.ts";

/** An event to publish. */
const EVENT: ConversationEvent = {
  number: 1,
  at: "2026-12-21T00:00:00.000Z",
  turnId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  kind: "turn_started",
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EventStream.publish", () => {
  it("gives the event to the listeners of its conversation only", () => {
    const stream = new EventStream();
    const first = { onEvent: vi.fn(), onClose: vi.fn() };
    const second = { onEvent: vi.fn(), onClose: vi.fn() };
    const other = { onEvent: vi.fn(), onClose: vi.fn() };
    stream.subscribe("a", first);
    stream.subscribe("a", second);
    stream.subscribe("b", other);
    stream.publish("a", EVENT);
    expect(first.onEvent.mock.calls).toEqual([[EVENT]]);
    expect(second.onEvent.mock.calls).toEqual([[EVENT]]);
    expect(other.onEvent).not.toHaveBeenCalled();
  });

  it("goes on when a listener throws", () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const stream = new EventStream();
    const failing = (): void => {
      throw new Error("a private text");
    };
    const second = { onEvent: vi.fn(), onClose: vi.fn() };
    stream.subscribe("a", { onEvent: failing, onClose: vi.fn() });
    stream.subscribe("a", second);
    stream.publish("a", EVENT);
    expect(second.onEvent).toHaveBeenCalledOnce();
    expect(output).toHaveBeenCalledOnce();
    expect(String(output.mock.calls[0])).not.toContain("a private text");
  });
});
