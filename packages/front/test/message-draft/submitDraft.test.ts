import { describe, expect, it } from "vitest";

import { EMPTY_DRAFT, submitDraft } from "../../src/lib/message-draft.ts";
import { attachmentOf } from "../helpers.ts";

describe("submitDraft", () => {
  it("starts sending the text, and forgets the last refusal", () => {
    const refused = { ...EMPTY_DRAFT, text: "Hello", refusal: "The agent is offline." };
    expect(submitDraft(refused)).toEqual({ ...EMPTY_DRAFT, text: "Hello", isSending: true });
  });

  it("gives the same draft back while it is being sent, so that it is sent once", () => {
    const sending = submitDraft({ ...EMPTY_DRAFT, text: "Hello" });
    expect(sending.isSending).toBe(true);
    expect(submitDraft(sending)).toBe(sending);
  });

  it("sends the files with a message, and leaves them out of an answer", () => {
    const draft = { ...EMPTY_DRAFT, text: "Hello", attachments: [attachmentOf()] };
    expect(submitDraft(draft).sentFiles).toEqual(draft.attachments);
    expect(submitDraft(draft, false).sentFiles).toEqual([]);
    expect(submitDraft(draft, false).attachments).toEqual(draft.attachments);
  });

  it("gives the same draft back when its text cannot be sent", () => {
    const tooLong = { ...EMPTY_DRAFT, text: "a".repeat(20_001) };
    expect(submitDraft(EMPTY_DRAFT)).toBe(EMPTY_DRAFT);
    expect(submitDraft(tooLong)).toBe(tooLong);
  });
});
