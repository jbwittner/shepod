import { describe, expect, it } from "vitest";

import { answerProblem } from "../../src/lib/answer-state.ts";
import { NEXT_QUESTION_ID, QUESTION_ID } from "../helpers.ts";

describe("answerProblem", () => {
  it("lets the first answer to the open question go", () => {
    expect(answerProblem(QUESTION_ID, undefined)).toBeUndefined();
  });

  it("refuses a second answer while the first one is on its way", () => {
    expect(answerProblem(QUESTION_ID, QUESTION_ID)).toBe("Your answer is already on its way.");
  });

  it("lets an answer go when the one on its way is for another question", () => {
    expect(answerProblem(NEXT_QUESTION_ID, QUESTION_ID)).toBeUndefined();
  });

  it("refuses an answer when no question is open, even after one was answered", () => {
    const message = "The agent no longer waits for this answer.";
    expect(answerProblem(undefined, undefined)).toBe(message);
    expect(answerProblem(undefined, QUESTION_ID)).toBe(message);
  });
});
