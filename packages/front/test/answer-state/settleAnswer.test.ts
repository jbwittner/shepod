import { describe, expect, it } from "vitest";

import { settleAnswer } from "../../src/lib/answer-state.ts";
import { NEXT_QUESTION_ID, QUESTION_ID } from "../helpers.ts";

describe("settleAnswer", () => {
  it("lets the user answer again once the answer is refused", () => {
    expect(settleAnswer(QUESTION_ID, QUESTION_ID, false)).toBeUndefined();
  });

  it("keeps the question answered once the core accepted, until it closes", () => {
    expect(settleAnswer(QUESTION_ID, QUESTION_ID, true)).toBe(QUESTION_ID);
  });

  it("changes nothing when the late refusal is about an earlier question", () => {
    expect(settleAnswer(NEXT_QUESTION_ID, QUESTION_ID, false)).toBe(NEXT_QUESTION_ID);
  });
});
