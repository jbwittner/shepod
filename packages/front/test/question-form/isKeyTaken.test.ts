import { describe, expect, it } from "vitest";

import { type FocusedElement, isKeyTaken, type KeyPage } from "../../src/lib/question-form.ts";

/** A page with the focus on this element, and an open dialog or none. */
function pageOf(activeElement: FocusedElement | null, dialog: object | null = null): KeyPage {
  return { activeElement, querySelector: () => dialog };
}

describe("isKeyTaken", () => {
  it.each(["INPUT", "TEXTAREA", "SELECT"])("is true in a field: %s", (tagName) => {
    expect(isKeyTaken(pageOf({ tagName }))).toBe(true);
  });

  it("is true in an editable element", () => {
    expect(isKeyTaken(pageOf({ tagName: "DIV", isContentEditable: true }))).toBe(true);
  });

  it("is true while a dialog is open, wherever the focus is", () => {
    expect(isKeyTaken(pageOf({ tagName: "BUTTON" }, {}))).toBe(true);
    expect(isKeyTaken(pageOf(null, {}))).toBe(true);
  });

  it("is false on a button, on the page itself, and without any focus", () => {
    expect(isKeyTaken(pageOf({ tagName: "BUTTON", isContentEditable: false }))).toBe(false);
    expect(isKeyTaken(pageOf({ tagName: "BODY" }))).toBe(false);
    expect(isKeyTaken(pageOf(null))).toBe(false);
  });
});
