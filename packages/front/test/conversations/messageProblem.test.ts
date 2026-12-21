import { describe, expect, it } from "vitest";

import { messageProblem } from "../../src/lib/conversations.ts";

describe("messageProblem", () => {
  it("is undefined for a message the core accepts, up to 20,000 characters", () => {
    expect(messageProblem("Hello")).toBeUndefined();
    expect(messageProblem("a".repeat(20_000))).toBeUndefined();
  });

  it("asks for a message when there is none, or only spaces", () => {
    expect(messageProblem("")).toBe("Write a message first.");
    expect(messageProblem(" \n\t")).toBe("Write a message first.");
  });

  it("says how long a message that is too long is", () => {
    expect(messageProblem("a".repeat(21_500))).toBe(
      "This message is too long: 21,500 characters, 20,000 at most.",
    );
  });
});
