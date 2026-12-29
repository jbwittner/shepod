import { describe, expect, it } from "vitest";

import { EMPTY_DRAFT, replaceMessage } from "../../src/lib/message-draft.ts";
import { attachmentOf } from "../helpers.ts";

describe("replaceMessage", () => {
  it("shows the text and the files of another tab, and no longer the last refusal", () => {
    const attachment = attachmentOf();
    const refused = { ...EMPTY_DRAFT, text: "One", attachments: [attachment], refusal: "Offline." };
    expect(replaceMessage(refused, { text: "Two" })).toEqual({ ...EMPTY_DRAFT, text: "Two" });
    expect(replaceMessage(EMPTY_DRAFT, { text: "", attachments: [attachment] })).toEqual({
      ...EMPTY_DRAFT,
      attachments: [attachment],
    });
  });
});
