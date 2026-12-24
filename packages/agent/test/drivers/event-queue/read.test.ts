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

  it("calls a function in its turn, once the events before it are handled, and gives its events", async () => {
    const queue = new EventQueue();
    const texts: string[] = [];
    queue.push([
      { kind: "text_delta", text: "one" },
      () => {
        texts.push("called");
        return [{ kind: "text_delta", text: "two" }];
      },
      { kind: "text_delta", text: "three" },
    ]);
    queue.end();
    for await (const event of queue.read()) {
      await settle();
      texts.push(event.kind === "text_delta" ? event.text : event.kind);
    }
    expect(texts).toEqual(["one", "called", "two", "three"]);
  });
});
