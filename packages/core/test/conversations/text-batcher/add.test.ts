import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TextBatcher } from "../../../src/conversations/text-batcher.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TextBatcher.add", () => {
  it("joins the pieces of 100 ms, counted from the first one", () => {
    const texts: string[] = [];
    const batcher = new TextBatcher((text) => texts.push(text));
    batcher.add("Hel");
    vi.advanceTimersByTime(60);
    batcher.add("lo");
    vi.advanceTimersByTime(39);
    expect(texts).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(texts).toEqual(["Hello"]);
    batcher.add(" you");
    vi.advanceTimersByTime(100);
    expect(texts).toEqual(["Hello", " you"]);
  });

  it("gives nothing for an empty piece", () => {
    const texts: string[] = [];
    new TextBatcher((text) => texts.push(text)).add("");
    vi.advanceTimersByTime(100);
    expect(texts).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the first half of an emoji until its second half comes", () => {
    const texts: string[] = [];
    const batcher = new TextBatcher((text) => texts.push(text));
    batcher.add("a\ud83d");
    vi.advanceTimersByTime(100);
    expect(texts).toEqual(["a"]);
    batcher.add("\ude00b");
    vi.advanceTimersByTime(100);
    expect(texts).toEqual(["a", "😀b"]);
  });

  it("gives a text that fills an event at once, without waiting for the delay", () => {
    const texts: string[] = [];
    const batcher = new TextBatcher((text) => texts.push(text));
    batcher.add("a".repeat(15_999));
    expect(texts).toEqual([]);
    batcher.add("b");
    expect(texts).toEqual([`${"a".repeat(15_999)}b`]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the half of an emoji that ends a full text", () => {
    const texts: string[] = [];
    const batcher = new TextBatcher((text) => texts.push(text));
    batcher.add(`${"a".repeat(15_999)}\ud83d`);
    expect(texts).toEqual(["a".repeat(15_999)]);
    batcher.add("\ude00");
    vi.advanceTimersByTime(100);
    expect(texts).toEqual(["a".repeat(15_999), "😀"]);
  });
});
