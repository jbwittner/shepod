import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TextBatcher } from "../../../src/conversations/text-batcher.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TextBatcher.flush", () => {
  it("gives the waiting text at once, and only once", () => {
    const texts: string[] = [];
    const batcher = new TextBatcher((text) => texts.push(text));
    batcher.add("Hello", 1);
    batcher.flush();
    expect(texts).toEqual(["Hello"]);
    expect(vi.getTimerCount()).toBe(0);
    batcher.flush();
    expect(texts).toEqual(["Hello"]);
  });

  it("gives a half emoji too, since nothing may follow", () => {
    const texts: string[] = [];
    const batcher = new TextBatcher((text) => texts.push(text));
    batcher.add("a\ud83d", 1);
    batcher.flush();
    expect(texts).toEqual(["a\ud83d"]);
  });
});
