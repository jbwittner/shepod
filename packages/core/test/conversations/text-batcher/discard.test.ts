import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TextBatcher } from "../../../src/conversations/text-batcher.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TextBatcher.discard", () => {
  it("forgets the waiting text and its timer", () => {
    const texts: string[] = [];
    const batcher = new TextBatcher((text) => texts.push(text));
    batcher.add("Hello");
    batcher.discard();
    expect(vi.getTimerCount()).toBe(0);
    batcher.flush();
    expect(texts).toEqual([]);
  });
});
