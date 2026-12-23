import { describe, expect, it } from "vitest";

import { choose } from "../../src/lib/question-form.ts";
import { questionOf } from "../helpers.ts";

const QUESTIONS = [questionOf(), questionOf({ isMultiple: true })];

describe("choose", () => {
  it("replaces the previous choice of a question that takes one", () => {
    expect(choose([["Red"], []], QUESTIONS, 0, "Blue")).toEqual([["Blue"], []]);
  });

  it("keeps the choice of a question that takes one when it is chosen again", () => {
    expect(choose([["Red"], []], QUESTIONS, 0, "Red")).toEqual([["Red"], []]);
  });

  it("adds, then removes, a choice of a question that takes several", () => {
    const one = choose([[], []], QUESTIONS, 1, "Red");
    const both = choose(one, QUESTIONS, 1, "Blue");
    expect(both).toEqual([[], ["Red", "Blue"]]);
    expect(choose(both, QUESTIONS, 1, "Red")).toEqual([[], ["Blue"]]);
  });

  it("does not change the selection given", () => {
    const selection = [["Red"], ["Red"]];
    const next = choose(selection, QUESTIONS, 1, "Blue");
    expect(selection).toEqual([["Red"], ["Red"]]);
    expect(next).not.toBe(selection);
  });
});
