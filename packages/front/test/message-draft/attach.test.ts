import { describe, expect, it } from "vitest";

import { attach, EMPTY_DRAFT } from "../../src/lib/message-draft.ts";
import { attachmentOf } from "../helpers.ts";

describe("attach", () => {
  it("adds the file after the others, and forgets the last refusal", () => {
    const [first, second] = [attachmentOf(), attachmentOf()];
    const refused = { ...EMPTY_DRAFT, text: "Hello", attachments: [first], refusal: "Offline." };
    expect(attach(refused, second)).toEqual({
      ...EMPTY_DRAFT,
      text: "Hello",
      attachments: [first, second],
    });
  });
});
