import { describe, expect, it } from "vitest";

import { type AnswerRequest, AnswerRequestSchema } from "../../../src/index.ts";

const request: AnswerRequest = {
  turnId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11",
  questionId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  reply: { kind: "message", text: "Do as you like." },
};

/** Tells whether the schema accepts the valid request with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return AnswerRequestSchema.safeParse({ ...request, ...changes }).success;
}

describe("AnswerRequestSchema", () => {
  it("accepts the answer to a question of a turn", () => {
    expect(AnswerRequestSchema.parse(request)).toEqual(request);
  });

  it("rejects a malformed identifier or reply, and an unknown field", () => {
    expect(isAccepted({ turnId: "1" })).toBe(false);
    expect(isAccepted({ questionId: "1" })).toBe(false);
    expect(isAccepted({ reply: { kind: "message", text: " " } })).toBe(false);
    expect(isAccepted({ extra: true })).toBe(false);
  });
});
