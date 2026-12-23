import { describe, expect, it } from "vitest";

import { readQuestionTimeout } from "../../../src/config/config.ts";

describe("readQuestionTimeout", () => {
  it("is 300 seconds when not set or empty", () => {
    expect(readQuestionTimeout({})).toBe(300);
    expect(readQuestionTimeout({ SHEPOD_QUESTION_TIMEOUT: "" })).toBe(300);
  });

  it.each([
    ["30", 30],
    ["86400", 86_400],
    ["0", 0],
    ["never", "never"],
  ])("reads %s", (text, expected) => {
    expect(readQuestionTimeout({ SHEPOD_QUESTION_TIMEOUT: text })).toBe(expected);
  });

  it.each(["29", "86401", "-1", "60.5", "1e3", "5m", "Never"])("refuses %s", (text) => {
    expect(readQuestionTimeout({ SHEPOD_QUESTION_TIMEOUT: text })).toBeUndefined();
  });
});
