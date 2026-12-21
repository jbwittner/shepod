import { describe, expect, it } from "vitest";

import { cutText } from "../../../src/conversations/cut-text.ts";

describe("cutText", () => {
  it("keeps a text within the length", () => {
    expect(cutText("abc", 3)).toBe("abc");
  });

  it("cuts a longer text at the length", () => {
    expect(cutText("abcd", 3)).toBe("abc");
  });

  it("does not cut an emoji in two", () => {
    expect(cutText("ab😀d", 3)).toBe("ab");
    expect(cutText("a😀d", 3)).toBe("a😀");
  });
});
