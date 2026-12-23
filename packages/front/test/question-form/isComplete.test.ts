import { describe, expect, it } from "vitest";

import { isComplete } from "../../src/lib/question-form.ts";

describe("isComplete", () => {
  it("is true once every question has a choice", () => {
    expect(isComplete([["Red"], ["Blue", "Red"]])).toBe(true);
  });

  it("is false while a question has none", () => {
    expect(isComplete([["Red"], []])).toBe(false);
  });
});
