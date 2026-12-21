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
    batcher.add("Hello");
    batcher.flush();
    expect(texts).toEqual(["Hello"]);
    expect(vi.getTimerCount()).toBe(0);
    batcher.flush();
    expect(texts).toEqual(["Hello"]);
  });

  it("cuts a long text into pieces of 16,000 characters, without losing any nor cutting an emoji", () => {
    const texts: string[] = [];
    const batcher = new TextBatcher((text) => texts.push(text));
    const long = `${"a".repeat(15_999)}😀${"b".repeat(20_000)}`;
    batcher.add(long.slice(0, 10_000));
    batcher.add(long.slice(10_000));
    batcher.flush();
    expect(texts.map((text) => text.length)).toEqual([15_999, 16_000, 4_002]);
    expect(texts.join("")).toBe(long);
    expect(texts[1]?.startsWith("😀")).toBe(true);
  });

  it("gives a half emoji too, since nothing may follow", () => {
    const texts: string[] = [];
    const batcher = new TextBatcher((text) => texts.push(text));
    batcher.add("a\ud83d");
    batcher.flush();
    expect(texts).toEqual(["a\ud83d"]);
  });
});
