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

describe("EventStream.subscribe", () => {
  it("stops giving events once unsubscribed, even during a publication", () => {
    const stream = new EventStream();
    const second = { onEvent: vi.fn(), onClose: vi.fn() };
    let unsubscribeFirst = (): void => {};
    const first = {
      onEvent: vi.fn(() => {
        unsubscribeFirst();
      }),
      onClose: vi.fn(),
    };
    unsubscribeFirst = stream.subscribe("a", first);
    stream.subscribe("a", second);
    stream.publish("a", EVENT);
    stream.publish("a", EVENT);
    expect(first.onEvent).toHaveBeenCalledTimes(1);
    expect(second.onEvent).toHaveBeenCalledTimes(2);
  });

  it("closes at once a listener that comes after close", () => {
    const stream = new EventStream();
    stream.close();
    const late = { onEvent: vi.fn(), onClose: vi.fn() };
    stream.subscribe("a", late);
    stream.publish("a", EVENT);
    expect(late.onClose).toHaveBeenCalledOnce();
    expect(late.onEvent).not.toHaveBeenCalled();
  });
});
