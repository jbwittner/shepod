import { describe, expect, it } from "vitest";

import { EMPTY_DRAFT, putBack } from "../../src/lib/message-draft.ts";
import { attachmentOf } from "../helpers.ts";

const SENDING = { ...EMPTY_DRAFT, text: "New", isSending: true };

describe("putBack", () => {
  it("puts the text before the one being written, with a blank line between", () => {
    const written = { ...EMPTY_DRAFT, text: "New" };
    expect(putBack(written, { text: "Old" })).toEqual({ ...EMPTY_DRAFT, text: "Old\n\nNew" });
  });

  it("is the text alone in an empty draft", () => {
    expect(putBack(EMPTY_DRAFT, { text: "Old" })).toEqual({ ...EMPTY_DRAFT, text: "Old" });
  });

  it("does not change the text shown while it is being sent", () => {
    expect(putBack(SENDING, { text: "Old" })).toEqual({ ...SENDING, takenBack: { text: "Old" } });
  });

  it("puts a second text before the first one, also while a message is being sent", () => {
    expect(putBack(putBack(EMPTY_DRAFT, { text: "Second" }), { text: "First" }).text).toBe(
      "First\n\nSecond",
    );
    expect(putBack(putBack(SENDING, { text: "Second" }), { text: "First" }).takenBack.text).toBe(
      "First\n\nSecond",
    );
  });

  it("puts the files before those of the draft, each one once", () => {
    const [first, second] = [attachmentOf(), attachmentOf()];
    const written = { ...EMPTY_DRAFT, attachments: [second] };
    const back = putBack(written, { text: "Old", attachments: [first, second] });
    expect(back).toEqual({ ...EMPTY_DRAFT, text: "Old", attachments: [first, second] });
  });
});
