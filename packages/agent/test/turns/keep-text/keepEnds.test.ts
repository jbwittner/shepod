import { describe, expect, it } from "vitest";

import { keepEnds } from "../../../src/turns/keep-text.ts";

/** The longest part kept on each side. */
const PART = 16_000;

describe("keepEnds", () => {
  it.each([0, 1, PART, 2 * PART])("keeps a text of %i characters whole", (length) => {
    const text = "ab".repeat(PART).slice(0, length);
    const { start, omitted, end } = keepEnds(text);
    expect(omitted).toBe(0);
    expect(start + end).toBe(text);
  });

  it("keeps the start and the end of a longer text, and counts what is left out", () => {
    const text = `${"a".repeat(PART)}${"b".repeat(123)}${"c".repeat(PART)}`;
    expect(keepEnds(text)).toEqual({
      start: "a".repeat(PART),
      omitted: 123,
      end: "c".repeat(PART),
    });
  });

  it("never cuts an emoji in two, on either side", () => {
    const text = `${"a".repeat(PART - 1)}😀${"b".repeat(100)}😀${"c".repeat(PART - 1)}`;
    const { start, omitted, end } = keepEnds(text);
    expect(start).toBe("a".repeat(PART - 1));
    expect(end).toBe("c".repeat(PART - 1));
    expect(start.length + omitted + end.length).toBe(text.length);
  });
});
