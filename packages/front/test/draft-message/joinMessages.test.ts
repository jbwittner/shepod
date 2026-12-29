import { describe, expect, it } from "vitest";

import { joinMessages } from "../../src/lib/draft-message.ts";
import { attachmentOf } from "../helpers.ts";

describe("joinMessages", () => {
  it("joins the texts, and names no file when there is none", () => {
    expect(joinMessages({ text: "Old" }, { text: "New" })).toStrictEqual({ text: "Old\n\nNew" });
  });

  it("has the files of both, each one once", () => {
    const [first, second] = [attachmentOf(), attachmentOf()];
    const old = { text: "", attachments: [first, second] };
    expect(joinMessages(old, { text: "New", attachments: [first] })).toEqual({
      text: "New",
      attachments: [first, second],
    });
  });
});
