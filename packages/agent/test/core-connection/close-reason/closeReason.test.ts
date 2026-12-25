import { describe, expect, it } from "vitest";

import { closeReason } from "../../../src/core-connection/close-reason.ts";

describe("closeReason", () => {
  it("keeps a reason that fits", () => {
    expect(closeReason("agent shutting down")).toBe("agent shutting down");
    expect(closeReason("a".repeat(123))).toBe("a".repeat(123));
  });

  it("cuts a longer one to 123 bytes", () => {
    expect(closeReason("a".repeat(124))).toBe("a".repeat(123));
  });

  it.each([
    ["é", 2, 61],
    ["€", 3, 41],
    ["🙂", 4, 30],
  ])("counts the bytes and not the characters, and cuts none: %s", (character, bytes, count) => {
    const reason = closeReason(character.repeat(200));
    expect(reason).toBe(character.repeat(count));
    expect(Buffer.byteLength(reason)).toBe(count * bytes);
  });
});
