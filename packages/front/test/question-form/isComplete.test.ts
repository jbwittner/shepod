import { describe, expect, it } from "vitest";

import { isComplete } from "../../src/lib/question-form.ts";

describe("isComplete", () => {
  it("is true once every question has a choice", () => {
    expect(isComplete([[0], [1, 0]])).toBe(true);
  });

  it("is false while a question has none", () => {
    expect(isComplete([[0], []])).toBe(false);
  });
});
