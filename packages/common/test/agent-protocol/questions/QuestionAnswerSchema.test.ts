import { describe, expect, it } from "vitest";

import { type QuestionAnswer, QuestionAnswerSchema } from "../../../src/index.ts";

const answer: QuestionAnswer = {
  type: "question_answer",
  turnId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11",
  questionId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  reply: { kind: "choices", choices: [["Red"]] },
};

/** Tells whether the schema accepts the valid answer with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return QuestionAnswerSchema.safeParse({ ...answer, ...changes }).success;
}

describe("QuestionAnswerSchema", () => {
  it("accepts the answer the core sends", () => {
    expect(QuestionAnswerSchema.parse(answer)).toEqual(answer);
  });

  it("rejects another type, a malformed identifier or reply, and an unknown field", () => {
    expect(isAccepted({ type: "turn_stop" })).toBe(false);
    expect(isAccepted({ turnId: "1" })).toBe(false);
    expect(isAccepted({ questionId: "1" })).toBe(false);
    expect(isAccepted({ reply: undefined })).toBe(false);
    expect(isAccepted({ extra: true })).toBe(false);
  });
});
