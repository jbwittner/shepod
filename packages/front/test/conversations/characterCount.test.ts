import { describe, expect, it } from "vitest";

import { characterCount } from "../../src/lib/conversations.ts";

describe("characterCount", () => {
  it("says how many characters the message has, and how many it may have", () => {
    expect(characterCount("a".repeat(21_500))).toBe("21,500 / 20,000 characters");
  });
});
