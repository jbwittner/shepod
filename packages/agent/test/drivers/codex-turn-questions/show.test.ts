import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchTurnQuestions, codexCard, lastQuestionId, settle, spyOnLogs } from "../../helpers.ts";

const DEFAULT_ANSWER = "Nobody answered. Decide by yourself, and say what you chose.";
const FIRST_TEXT = [{ kind: "text_delta", text: "First?" }];
const SECOND_TEXT = [{ kind: "text_delta", text: "Second?" }];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("CodexTurnQuestions.show", () => {
  it("opens a card without a text, and gives the reply to Codex in its own labels", async () => {
    const { questions, desk, reported, steered } = benchTurnQuestions();
    expect(questions.show(codexCard("First?"))).toEqual([]);
    expect(reported).toMatchObject([
      { kind: "question_asked", questions: [{ question: "First?" }], timeoutSeconds: 30 },
    ]);
    desk.answer(lastQuestionId(reported), { kind: "choices", choices: [[1]] });
    await settle();
    expect(steered).toEqual(["First?: blue"]);
    expect(reported[1]).toMatchObject({ kind: "question_closed", outcome: "answered" });
  });

  it("gives the text of a question that waits for another, and its card later without the text", async () => {
    const { questions, desk, reported, given, steered } = benchTurnQuestions();
    questions.show(codexCard("First?"));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(questions.show(codexCard("Second?"))).toEqual(SECOND_TEXT);
    expect(reported).toHaveLength(1);
    desk.answer(lastQuestionId(reported), { kind: "message", text: "One" });
    await settle();
    expect(reported[2]).toMatchObject({
      kind: "question_asked",
      questions: [{ question: "Second?" }],
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(reported).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(reported[3]).toMatchObject({ outcome: "timed_out" });
    expect(steered).toEqual(["One", DEFAULT_ANSWER]);
    expect(given).toEqual([]);
    // None is open any more.
    expect(questions.show(codexCard("Third?"))).toEqual([]);
  });

  it("tells Codex to decide at the end of the wait, once the card says so; a refusal changes nothing", async () => {
    const logs = spyOnLogs();
    const { questions, reported, steered, refuseSteers } = benchTurnQuestions();
    refuseSteers();
    questions.show(codexCard("First?"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(steered).toEqual([DEFAULT_ANSWER]);
    expect(reported.slice(1)).toMatchObject([{ kind: "question_closed", outcome: "timed_out" }]);
    expect(logs()).toHaveLength(1);
    expect(logs()[0]).not.toContain("private");
  });

  it("gives the text and tells Codex to decide at once when the agent never asks", async () => {
    const { questions, reported, steered } = benchTurnQuestions({ isAsking: false });
    expect(questions.show(codexCard("First?"))).toEqual(FIRST_TEXT);
    await settle();
    expect(steered).toEqual([DEFAULT_ANSWER]);
    expect(reported).toEqual([]);
  });

  it.each(["closed", "stopped"])("only gives the text once %s", async (how) => {
    for (const isAsking of [true, false]) {
      const { questions, reported, steered, stop } = benchTurnQuestions({ isAsking });
      if (how === "closed") {
        await questions.close();
      } else {
        stop.abort();
      }
      expect(questions.show(codexCard("First?"))).toEqual(FIRST_TEXT);
      await settle();
      expect(steered).toEqual([]);
      expect(reported).toEqual([]);
    }
  });

  it("gives the text and tells Codex to decide when the card is refused", async () => {
    const logs = spyOnLogs();
    const { questions, given, steered } = benchTurnQuestions({ isReportRefused: true });
    expect(questions.show(codexCard("First?"))).toEqual([]);
    await settle();
    expect(given).toEqual(FIRST_TEXT);
    expect(steered).toEqual([DEFAULT_ANSWER]);
    expect(logs()).toHaveLength(1);
    expect(logs()[0]).not.toContain("private");
  });
});
