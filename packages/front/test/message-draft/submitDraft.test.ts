import { describe, expect, it } from "vitest";

import { EMPTY_DRAFT, submitDraft } from "../../src/lib/message-draft.ts";

describe("submitDraft", () => {
  it("starts sending the text, and forgets the last refusal", () => {
    const refused = { text: "Hello", isSending: false, refusal: "The agent is offline." };
    expect(submitDraft(refused)).toEqual({ text: "Hello", isSending: true, refusal: undefined });
  });

  it("gives the same draft back while it is being sent, so that it is sent once", () => {
    const sending = submitDraft({ ...EMPTY_DRAFT, text: "Hello" });
    expect(sending.isSending).toBe(true);
    expect(submitDraft(sending)).toBe(sending);
  });

  it("gives the same draft back when its text cannot be sent", () => {
    const tooLong = { ...EMPTY_DRAFT, text: "a".repeat(20_001) };
    expect(submitDraft(EMPTY_DRAFT)).toBe(EMPTY_DRAFT);
    expect(submitDraft(tooLong)).toBe(tooLong);
  });
});
