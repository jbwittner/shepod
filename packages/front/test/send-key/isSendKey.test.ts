import { describe, expect, it } from "vitest";

import { isSendKey } from "../../src/lib/send-key.ts";

const ENTER = { key: "Enter", shiftKey: false, isComposing: false, keyCode: 13 };

describe("isSendKey", () => {
  it("sends on Enter, not on another key", () => {
    expect(isSendKey(ENTER)).toBe(true);
    expect(isSendKey({ ...ENTER, key: "a", keyCode: 65 })).toBe(false);
  });

  it("adds a line on Shift+Enter", () => {
    expect(isSendKey({ ...ENTER, shiftKey: true })).toBe(false);
  });

  it("leaves Enter to an input method that composes, in Safari too", () => {
    expect(isSendKey({ ...ENTER, isComposing: true })).toBe(false);
    expect(isSendKey({ ...ENTER, keyCode: 229 })).toBe(false);
  });
});
