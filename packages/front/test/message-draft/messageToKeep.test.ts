import { describe, expect, it } from "vitest";

import { EMPTY_DRAFT, messageToKeep, putBack } from "../../src/lib/message-draft.ts";
import { attachmentOf } from "../helpers.ts";

const SENDING = { ...EMPTY_DRAFT, text: "New", isSending: true };

describe("messageToKeep", () => {
  it("is the message shown when no other one waits", () => {
    const attachment = attachmentOf();
    expect(messageToKeep(EMPTY_DRAFT)).toStrictEqual({ text: "" });
    expect(messageToKeep({ ...SENDING, attachments: [attachment] })).toStrictEqual({
      text: "New",
      attachments: [attachment],
    });
  });

  it("has the message taken back during a send before the one shown", () => {
    const [old, current] = [attachmentOf(), attachmentOf()];
    const sending = { ...SENDING, attachments: [current] };
    expect(messageToKeep(putBack(sending, { text: "Old", attachments: [old] }))).toEqual({
      text: "Old\n\nNew",
      attachments: [old, current],
    });
  });
});
