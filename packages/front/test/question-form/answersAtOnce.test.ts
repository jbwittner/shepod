import { describe, expect, it } from "vitest";

import { answersAtOnce } from "../../src/lib/question-form.ts";
import { questionOf } from "../helpers.ts";

describe("answersAtOnce", () => {
  it("is true for one question that takes one choice", () => {
    expect(answersAtOnce([questionOf()])).toBe(true);
  });

  it.each([
    ["several questions", [questionOf(), questionOf()]],
    ["several choices", [questionOf({ isMultiple: true })]],
    ["no option", [questionOf({ options: [] })]],
  ])("is false with %s", (_case, questions) => {
    expect(answersAtOnce(questions)).toBe(false);
  });
});
