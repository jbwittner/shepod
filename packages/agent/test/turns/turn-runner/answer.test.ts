import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  askQuestion,
  createRunner,
  FIRST,
  lastQuestionId,
  OTHER,
  questionAnswer,
  settle,
  THIRD,
} from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TurnRunner.answer", () => {
  it("gives the reply to the driver of the turn it names, and to no other", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    runner.start(OTHER);
    await settle();
    void askQuestion(driver.runs[0]);
    const result = askQuestion(driver.runs[1]);
    const questionId = lastQuestionId(eventsOf(OTHER));
    const answer = questionAnswer(OTHER, questionId);
    const { reply } = answer;
    runner.answer(answer);
    await expect(result).resolves.toEqual({ outcome: "answered", reply });
    expect(eventsOf(OTHER).slice(1)).toEqual([
      { kind: "question_closed", questionId, outcome: "answered", reply },
    ]);
    expect(eventsOf(FIRST)).toHaveLength(1);
    expect(driver.runs[1]?.signal.aborted).toBe(false);
  });

  it("does nothing for an unknown turn, or a question of another turn", async () => {
    const { runner, driver, sent, eventsOf } = createRunner();
    runner.start(FIRST);
    runner.start(OTHER);
    await settle();
    void askQuestion(driver.runs[0]);
    const questionId = lastQuestionId(eventsOf(FIRST));
    runner.answer(questionAnswer(THIRD, questionId));
    runner.answer(questionAnswer(OTHER, questionId));
    expect(sent).toHaveLength(1);
  });
});
