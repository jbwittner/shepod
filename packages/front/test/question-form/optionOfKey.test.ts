import { describe, expect, it } from "vitest";

import { type OptionKeyPress, optionOfKey } from "../../src/lib/question-form.ts";
import { questionOf } from "../helpers.ts";

const PRESS: OptionKeyPress = {
  key: "1",
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  repeat: false,
};
const QUESTIONS = [questionOf()];

describe("optionOfKey", () => {
  it("gives the position, from 0, of the option of this number, from 1", () => {
    expect(optionOfKey(PRESS, false, QUESTIONS)).toBe(0);
    expect(optionOfKey({ ...PRESS, key: "2" }, false, QUESTIONS)).toBe(1);
  });

  it("chooses nothing while the user types, so that 1 is a character", () => {
    expect(optionOfKey(PRESS, true, QUESTIONS)).toBeUndefined();
  });

  it.each(["altKey", "ctrlKey", "metaKey"] as const)("chooses nothing with %s", (modifier) => {
    expect(optionOfKey({ ...PRESS, [modifier]: true }, false, QUESTIONS)).toBeUndefined();
  });

  it("chooses nothing when the key is held down, which would answer the next question", () => {
    expect(optionOfKey({ ...PRESS, repeat: true }, false, QUESTIONS)).toBeUndefined();
  });

  it.each(["3", "0", "a", "Enter", " "])("chooses nothing with the key %o", (key) => {
    expect(optionOfKey({ ...PRESS, key }, false, QUESTIONS)).toBeUndefined();
  });

  it("chooses nothing when a choice does not send the answer", () => {
    expect(optionOfKey(PRESS, false, [questionOf({ isMultiple: true })])).toBeUndefined();
  });
});
