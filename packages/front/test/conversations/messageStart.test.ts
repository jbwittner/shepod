import { describe, expect, it } from "vitest";

import { messageStart } from "../../src/lib/conversations.ts";

describe("messageStart", () => {
  it("is the first 40 characters, or the whole of a shorter message", () => {
    expect(messageStart("Fix the test")).toBe("Fix the test");
    expect(messageStart("a".repeat(41))).toBe("a".repeat(40));
  });

  it("does not cut an emoji in two", () => {
    expect(messageStart(`${"a".repeat(39)}🙂b`)).toBe(`${"a".repeat(39)}🙂`);
  });
});
