import { describe, expect, it } from "vitest";

import { canSend, EMPTY_DRAFT } from "../../src/lib/message-draft.ts";

describe("canSend", () => {
  it("is true for a message the core accepts, also after a refusal", () => {
    expect(canSend({ ...EMPTY_DRAFT, text: "Hello" })).toBe(true);
    expect(canSend({ text: "Hello", isSending: false, refusal: "Offline." })).toBe(true);
  });

  it("is false for an empty message, and while it is being sent", () => {
    expect(canSend(EMPTY_DRAFT)).toBe(false);
    expect(canSend({ ...EMPTY_DRAFT, text: "Hello", isSending: true })).toBe(false);
  });
});
