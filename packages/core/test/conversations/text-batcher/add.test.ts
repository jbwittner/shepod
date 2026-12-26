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
    batcher.add("Hel", 1);
    vi.advanceTimersByTime(60);
    batcher.add("lo", 1);
    vi.advanceTimersByTime(39);
    expect(texts).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(texts).toEqual(["Hello"]);
    batcher.add(" you", 1);
    vi.advanceTimersByTime(100);
    expect(texts).toEqual(["Hello", " you"]);
  });

  it("gives nothing for an empty piece", () => {
    const texts: string[] = [];
    new TextBatcher((text) => texts.push(text)).add("", 1);
    vi.advanceTimersByTime(100);
    expect(texts).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives each text with the number of its last piece", () => {
    const given: [string, number][] = [];
    const batcher = new TextBatcher((text, sequence) => given.push([text, sequence]));
    batcher.add("Hel", 4);
    batcher.add("lo", 5);
    vi.advanceTimersByTime(100);
    batcher.add(" you", 6);
    vi.advanceTimersByTime(100);
    expect(given).toEqual([
      ["Hello", 5],
      [" you", 6],
    ]);
  });

  it("never cuts a piece: the text before one that would not fit is given first", () => {
    const given: [number, number][] = [];
    const batcher = new TextBatcher((text, sequence) => given.push([text.length, sequence]));
    batcher.add("a".repeat(10_000), 1);
    batcher.add("b".repeat(10_000), 2);
    expect(given).toEqual([[10_000, 1]]);
    vi.advanceTimersByTime(100);
    expect(given).toEqual([
      [10_000, 1],
      [10_000, 2],
    ]);
  });

  it("keeps whole a text that ends with half an emoji, until the other half comes", () => {
    const texts: string[] = [];
    const batcher = new TextBatcher((text) => texts.push(text));
    batcher.add("a\ud83d", 1);
    vi.advanceTimersByTime(1_000);
    expect(texts).toEqual([]);
    batcher.add("\ude00b", 2);
    vi.advanceTimersByTime(100);
    expect(texts).toEqual(["a😀b"]);
  });

  it("gives half an emoji after one second more: the agent may wait for this text to be stored", () => {
    const texts: string[] = [];
    new TextBatcher((text) => texts.push(text)).add("a\ud83d", 1);
    vi.advanceTimersByTime(1_099);
    expect(texts).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(texts).toEqual(["a\ud83d"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives a text that fills an event at once, without waiting for the delay", () => {
    const texts: string[] = [];
    const batcher = new TextBatcher((text) => texts.push(text));
    batcher.add("a".repeat(15_999), 1);
    expect(texts).toEqual([]);
    batcher.add("b", 2);
    expect(texts).toEqual([`${"a".repeat(15_999)}b`]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
