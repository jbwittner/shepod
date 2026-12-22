import { describe, expect, it } from "vitest";

import { writeDraft } from "../../src/lib/message-draft.ts";

describe("writeDraft", () => {
  it("has the new text, and no longer the refusal of the previous one", () => {
    const refused = { text: "Hello", isSending: false, refusal: "The agent is offline." };
    const written = { text: "Hello!", isSending: false, refusal: undefined };
    expect(writeDraft(refused, "Hello!")).toEqual(written);
  });
});
