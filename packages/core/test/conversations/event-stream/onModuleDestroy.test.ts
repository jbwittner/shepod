import { describe, expect, it, vi } from "vitest";

import { EventStream } from "../../../src/conversations/event-stream.ts";

describe("EventStream.onModuleDestroy", () => {
  it("closes the stream: its listeners are told", () => {
    const stream = new EventStream();
    const listener = { onEvent: vi.fn(), onClose: vi.fn() };
    stream.subscribe("a", listener);
    stream.onModuleDestroy();
    expect(listener.onClose).toHaveBeenCalledOnce();
  });
});
