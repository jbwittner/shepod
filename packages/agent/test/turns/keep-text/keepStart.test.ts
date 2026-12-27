import { describe, expect, it } from "vitest";

import { keepStart } from "../../../src/turns/keep-text.ts";

/** The longest part kept. */
const PART = 16_000;

describe("keepStart", () => {
  it("keeps a short text whole", () => {
    expect(keepStart("echo hello")).toEqual({ start: "echo hello", omitted: 0, end: "" });
  });

  it("keeps only the start of a longer one, and counts what is left out", () => {
    const text = `${"a".repeat(PART)}${"b".repeat(PART + 5)}`;
    expect(keepStart(text)).toEqual({ start: "a".repeat(PART), omitted: PART + 5, end: "" });
  });
});
