import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EventQueue } from "../../../src/drivers/event-queue.ts";
import { readQueue, settle } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("EventQueue.read", () => {
  it("gives the events that came before it was called, then ends", async () => {
    const queue = new EventQueue();
    queue.push([{ kind: "completed" }]);
    queue.end();
    const read = readQueue(queue);
    await settle();
    expect(read.events).toEqual([{ kind: "completed" }]);
    expect(read.hasEnded()).toBe(true);
  });

  it("gives the events that come while the former ones are handled", async () => {
    const queue = new EventQueue();
    queue.push([{ kind: "text_delta", text: "one" }]);
    const texts: string[] = [];
    for await (const event of queue.read()) {
      if (event.kind === "text_delta") {
        texts.push(event.text);
        queue.push([{ kind: "completed" }]);
        queue.end();
      } else {
        texts.push(event.kind);
      }
    }
    expect(texts).toEqual(["one", "completed"]);
  });
});
