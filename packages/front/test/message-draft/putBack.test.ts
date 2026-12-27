import { describe, expect, it } from "vitest";

import { EMPTY_DRAFT, putBack } from "../../src/lib/message-draft.ts";

const SENDING = { ...EMPTY_DRAFT, text: "New", isSending: true };

describe("putBack", () => {
  it("puts the text before the one being written, with a blank line between", () => {
    const written = { ...EMPTY_DRAFT, text: "New" };
    expect(putBack(written, "Old")).toEqual({ ...EMPTY_DRAFT, text: "Old\n\nNew" });
  });

  it("is the text alone in an empty draft", () => {
    expect(putBack(EMPTY_DRAFT, "Old")).toEqual({ ...EMPTY_DRAFT, text: "Old" });
  });

  it("does not change the text shown while it is being sent", () => {
    expect(putBack(SENDING, "Old")).toEqual({ ...SENDING, takenBack: "Old" });
  });

  it("puts a second text before the first one, also while a message is being sent", () => {
    expect(putBack(putBack(EMPTY_DRAFT, "Second"), "First").text).toBe("First\n\nSecond");
    expect(putBack(putBack(SENDING, "Second"), "First").takenBack).toBe("First\n\nSecond");
  });
});
