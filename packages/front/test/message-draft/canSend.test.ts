import { describe, expect, it } from "vitest";

import { canSend, EMPTY_DRAFT } from "../../src/lib/message-draft.ts";
import { attachmentOf } from "../helpers.ts";

describe("canSend", () => {
  it("is true for a message the core accepts, also after a refusal", () => {
    expect(canSend({ ...EMPTY_DRAFT, text: "Hello" })).toBe(true);
    expect(canSend({ ...EMPTY_DRAFT, text: "Hello", refusal: "Offline." })).toBe(true);
  });

  it("is false for files without a text, and for more than the core accepts, unless they stay", () => {
    const attachments = Array.from({ length: 11 }, () => attachmentOf());
    expect(canSend({ ...EMPTY_DRAFT, attachments: [attachmentOf()] })).toBe(false);
    expect(canSend({ ...EMPTY_DRAFT, text: "Hello", attachments })).toBe(false);
    expect(canSend({ ...EMPTY_DRAFT, text: "Hello", attachments }, false)).toBe(true);
  });

  it("is false for an empty message, and while it is being sent", () => {
    expect(canSend(EMPTY_DRAFT)).toBe(false);
    expect(canSend({ ...EMPTY_DRAFT, text: "Hello", isSending: true })).toBe(false);
  });
});
