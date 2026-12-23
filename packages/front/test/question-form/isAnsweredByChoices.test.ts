import { describe, expect, it } from "vitest";

import { isAnsweredByChoices } from "../../src/lib/question-form.ts";
import { questionOf } from "../helpers.ts";

describe("isAnsweredByChoices", () => {
  it("is true when every question has options", () => {
    expect(isAnsweredByChoices([questionOf()])).toBe(true);
    expect(isAnsweredByChoices([questionOf(), questionOf({ isMultiple: true })])).toBe(true);
  });

  it("is false when one question has none: it could never get a choice", () => {
    expect(isAnsweredByChoices([questionOf(), questionOf({ options: [] })])).toBe(false);
    expect(isAnsweredByChoices([questionOf({ options: [] })])).toBe(false);
  });
});
