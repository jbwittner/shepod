import { describe, expect, it } from "vitest";

import { EMPTY_DRAFT, putBack, settleDraft } from "../../src/lib/message-draft.ts";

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
    const settled = settleDraft(putBack(SENDING, "Old"), undefined);
    expect(settled).toEqual({ ...EMPTY_DRAFT, text: "Old" });
  });

  it("shows the text taken back meanwhile before the one that was refused", () => {
    const settled = settleDraft(putBack(SENDING, "Old"), REFUSAL);
    expect(settled).toEqual({ ...EMPTY_DRAFT, text: "Old\n\nNew", refusal: REFUSAL });
  });
});
