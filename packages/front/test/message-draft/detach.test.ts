import { describe, expect, it } from "vitest";

import { detach, EMPTY_DRAFT } from "../../src/lib/message-draft.ts";
import { attachmentOf } from "../helpers.ts";

describe("detach", () => {
  it("removes this file only, and forgets the last refusal, which may be about it", () => {
    const [first, second] = [attachmentOf(), attachmentOf()];
    const refused = { ...EMPTY_DRAFT, attachments: [first, second], refusal: "A file is missing." };
    expect(detach(refused, first.id)).toEqual({ ...EMPTY_DRAFT, attachments: [second] });
  });
});
