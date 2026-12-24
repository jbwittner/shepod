import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  benchTurnQuestions,
  codexCard,
  lastQuestionId,
  outcomeOf,
  settle,
  spyOnLogs,
} from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("CodexTurnQuestions.close", () => {
  it("cancels the open question, and opens none of those that wait", async () => {
    const { questions, reported, steered } = benchTurnQuestions();
    questions.show(codexCard("First?"));
    questions.show(codexCard("Second?"));
    questions.show(codexCard("Third?"));
    await questions.close();
    await settle();
    expect(reported.map((event) => event.kind)).toEqual(["question_asked", "question_closed"]);
    expect(reported[1]).toMatchObject({ outcome: "cancelled" });
    expect(steered).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits for the verdict of Codex on a reply that it was given, and opens nothing after", async () => {
    const { questions, desk, reported, holdSteers } = benchTurnQuestions();
    const verdict = holdSteers();
    questions.show(codexCard("First?"));
    questions.show(codexCard("Second?"));
    desk.answer(lastQuestionId(reported), { kind: "message", text: "One" });
    const closing = outcomeOf(questions.close().then(() => "closed"));
    await vi.advanceTimersByTimeAsync(2_999);
    expect(closing).toEqual({});
    expect(reported).toHaveLength(1);
    verdict.resolve(undefined);
    await settle();
    expect(closing).toEqual({ value: "closed" });
    expect(reported.slice(1)).toMatchObject([{ kind: "question_closed", outcome: "answered" }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels the reply that Codex refuses, or on which it says nothing for 3 s", async () => {
    spyOnLogs();
    const refused = benchTurnQuestions();
    const verdict = refused.holdSteers();
    refused.questions.show(codexCard("First?"));
    refused.desk.answer(lastQuestionId(refused.reported), { kind: "message", text: "One" });
    const closing = outcomeOf(refused.questions.close().then(() => "closed"));
    verdict.reject(new Error("private"));
    await settle();
    expect(closing).toEqual({ value: "closed" });
    expect(refused.reported[1]).toMatchObject({ outcome: "cancelled" });

    const silent = benchTurnQuestions();
    silent.holdSteers();
    silent.questions.show(codexCard("First?"));
    silent.desk.answer(lastQuestionId(silent.reported), { kind: "message", text: "One" });
    const ending = outcomeOf(silent.questions.close().then(() => "closed"));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(ending).toEqual({ value: "closed" });
    expect(silent.reported[1]).toMatchObject({ outcome: "cancelled" });
  });

  it("does not wait for the verdict once the turn was asked to stop", async () => {
    const { questions, desk, reported, stop, holdSteers } = benchTurnQuestions();
    holdSteers();
    questions.show(codexCard("First?"));
    desk.answer(lastQuestionId(reported), { kind: "message", text: "One" });
    const closing = outcomeOf(questions.close().then(() => "closed"));
    await settle();
    expect(closing).toEqual({});
    stop.abort();
    await settle();
    expect(closing).toEqual({ value: "closed" });
    expect(reported[1]).toMatchObject({ outcome: "cancelled" });
  });
});
