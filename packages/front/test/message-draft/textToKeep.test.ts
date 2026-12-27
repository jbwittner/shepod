import { describe, expect, it } from "vitest";

import { EMPTY_DRAFT, putBack, textToKeep } from "../../src/lib/message-draft.ts";

const SENDING = { ...EMPTY_DRAFT, text: "New", isSending: true };

describe("textToKeep", () => {
  it("is the text shown when no other one waits", () => {
    expect(textToKeep(EMPTY_DRAFT)).toBe("");
    expect(textToKeep(SENDING)).toBe("New");
  });

  it("has the text taken back during a send before the one shown", () => {
    expect(textToKeep(putBack(SENDING, "Old"))).toBe("Old\n\nNew");
  });
});
