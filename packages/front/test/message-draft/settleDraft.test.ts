import { describe, expect, it } from "vitest";

import { EMPTY_DRAFT, putBack, settleDraft } from "../../src/lib/message-draft.ts";
import { attachmentOf } from "../helpers.ts";

const SENDING = { ...EMPTY_DRAFT, text: "New", isSending: true };
const REFUSAL = "The agent is offline.";

describe("settleDraft", () => {
  it("is empty once the message is sent", () => {
    expect(settleDraft(SENDING, undefined)).toEqual(EMPTY_DRAFT);
  });

  it("keeps the text of a refused message, and says why", () => {
    const refused = { ...EMPTY_DRAFT, text: "New", refusal: REFUSAL };
    expect(settleDraft(SENDING, REFUSAL)).toEqual(refused);
  });

  it("shows the text taken back meanwhile once the message is sent", () => {
    const settled = settleDraft(putBack(SENDING, { text: "Old" }), undefined);
    expect(settled).toEqual({ ...EMPTY_DRAFT, text: "Old" });
  });

  it("shows the text taken back meanwhile before the one that was refused", () => {
    const settled = settleDraft(putBack(SENDING, { text: "Old" }), REFUSAL);
    expect(settled).toEqual({ ...EMPTY_DRAFT, text: "Old\n\nNew", refusal: REFUSAL });
  });

  it("removes the files sent, and keeps those attached meanwhile or taken back", () => {
    const [sent, late, old] = [attachmentOf(), attachmentOf(), attachmentOf()];
    const sending = { ...SENDING, attachments: [sent, late], sentFiles: [sent] };
    const settled = settleDraft(putBack(sending, { text: "", attachments: [old] }), undefined);
    expect(settled).toEqual({ ...EMPTY_DRAFT, attachments: [old, late] });
  });

  it("keeps the files that an answer left for the next message", () => {
    const attachment = attachmentOf();
    const settled = settleDraft({ ...SENDING, attachments: [attachment] }, undefined);
    expect(settled).toEqual({ ...EMPTY_DRAFT, attachments: [attachment] });
  });

  it("keeps every file of a refused message", () => {
    const attachment = attachmentOf();
    const sending = { ...SENDING, attachments: [attachment], sentFiles: [attachment] };
    expect(settleDraft(sending, REFUSAL)).toEqual({
      ...EMPTY_DRAFT,
      text: "New",
      attachments: [attachment],
      refusal: REFUSAL,
    });
  });
});
