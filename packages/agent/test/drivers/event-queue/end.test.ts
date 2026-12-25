import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EventQueue } from "../../../src/drivers/event-queue.ts";
import { readQueue, settle } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("EventQueue.end", () => {
  it("ends who reads, after the events that are left", async () => {
    const queue = new EventQueue();
    const waiting = readQueue(queue);
    await settle();
    expect(waiting.hasEnded()).toBe(false);
    queue.push([{ kind: "completed" }]);
    queue.end();
    await settle();
    expect(waiting.events).toEqual([{ kind: "completed" }]);
    expect(waiting.hasEnded()).toBe(true);
  });
});
