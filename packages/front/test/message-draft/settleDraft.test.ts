import { describe, expect, it } from "vitest";

import { EMPTY_DRAFT, settleDraft } from "../../src/lib/message-draft.ts";

const SENDING = { text: "Hello", isSending: true, refusal: undefined };

describe("settleDraft", () => {
  it("is empty once the message is sent", () => {
    expect(settleDraft(SENDING, undefined)).toEqual(EMPTY_DRAFT);
  });

  it("keeps the text of a refused message, and says why", () => {
    const refusal = "The agent is offline.";
    expect(settleDraft(SENDING, refusal)).toEqual({ text: "Hello", isSending: false, refusal });
  });
});
