import { describe, expect, it } from "vitest";

import { choose } from "../../src/lib/question-form.ts";
import { questionOf } from "../helpers.ts";

const QUESTIONS = [questionOf(), questionOf({ isMultiple: true })];

describe("choose", () => {
  it("replaces the previous choice of a question that takes one", () => {
    expect(choose([[0], []], QUESTIONS, 0, 1)).toEqual([[1], []]);
  });

  it("keeps the choice of a question that takes one when it is chosen again", () => {
    expect(choose([[0], []], QUESTIONS, 0, 0)).toEqual([[0], []]);
  });

  it("adds, then removes, a choice of a question that takes several", () => {
    const one = choose([[], []], QUESTIONS, 1, 0);
    const both = choose(one, QUESTIONS, 1, 1);
    expect(both).toEqual([[], [0, 1]]);
    expect(choose(both, QUESTIONS, 1, 0)).toEqual([[], [1]]);
  });

  it("tells apart two options with the same label", () => {
    const option = { label: "Red", description: "" };
    const questions = [questionOf({ isMultiple: true, options: [option, option] })];
    const second = choose([[]], questions, 0, 1);
    expect(second).toEqual([[1]]);
    expect(choose(second, questions, 0, 0)).toEqual([[1, 0]]);
  });

  it("does not change the selection given", () => {
    const selection = [[0], [0]];
    const next = choose(selection, QUESTIONS, 1, 1);
    expect(selection).toEqual([[0], [0]]);
    expect(next).not.toBe(selection);
  });
});
