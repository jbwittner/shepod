import { describe, expect, it } from "vitest";

import { EMPTY_DRAFT, writeDraft } from "../../src/lib/message-draft.ts";

describe("writeDraft", () => {
  it("has the new text, and no longer the refusal of the previous one", () => {
    const refused = { ...EMPTY_DRAFT, text: "Hello", refusal: "The agent is offline." };
    const written = { ...EMPTY_DRAFT, text: "Hello!" };
    expect(writeDraft(refused, "Hello!")).toEqual(written);
  });
});
