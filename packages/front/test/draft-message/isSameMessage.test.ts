import { describe, expect, it } from "vitest";

import { isSameMessage } from "../../src/lib/draft-message.ts";
import { attachmentOf } from "../helpers.ts";

describe("isSameMessage", () => {
  it("compares the texts and the files, in their order", () => {
    const [first, second] = [attachmentOf(), attachmentOf()];
    const message = { text: "Hello", attachments: [first, second] };
    expect(isSameMessage(message, structuredClone(message))).toBe(true);
    expect(isSameMessage({ text: "Hello" }, { text: "Hello", attachments: [] })).toBe(true);
    expect(isSameMessage(message, { ...message, text: "Hi" })).toBe(false);
    expect(isSameMessage(message, { ...message, attachments: [first] })).toBe(false);
    expect(isSameMessage(message, { ...message, attachments: [second, first] })).toBe(false);
  });
});
