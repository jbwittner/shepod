import { describe, expect, it } from "vitest";

import { isEmptyMessage } from "../../src/lib/draft-message.ts";
import { attachmentOf } from "../helpers.ts";

describe("isEmptyMessage", () => {
  it("is true without a text nor a file", () => {
    expect(isEmptyMessage({ text: "" })).toBe(true);
    expect(isEmptyMessage({ text: "", attachments: [] })).toBe(true);
    expect(isEmptyMessage({ text: "Hello" })).toBe(false);
    expect(isEmptyMessage({ text: "", attachments: [attachmentOf()] })).toBe(false);
  });
});
