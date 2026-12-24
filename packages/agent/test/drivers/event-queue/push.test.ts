import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EventQueue } from "../../../src/drivers/event-queue.ts";
import { readQueue, settle } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("EventQueue.push", () => {
  it("adds the events at the end, whether somebody reads or not", async () => {
    const queue = new EventQueue();
    queue.push([{ kind: "text_delta", text: "one" }]);
    queue.push([]);
    const read = readQueue(queue);
    await settle();
    queue.push([{ kind: "text_delta", text: "two" }, { kind: "completed" }]);
    await settle();
    expect(read.events).toEqual([
      { kind: "text_delta", text: "one" },
      { kind: "text_delta", text: "two" },
      { kind: "completed" },
    ]);
    expect(read.hasEnded()).toBe(false);
  });
});
