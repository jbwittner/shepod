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
    const { show, desk, reported, steered } = benchTurnQuestions();
    expect(show(codexCard("First?"))).toEqual([]);
    expect(reported).toMatchObject([
      { kind: "question_asked", questions: [{ question: "First?" }], timeoutSeconds: 30 },
    ]);
    desk.answer(lastQuestionId(reported), { kind: "choices", choices: [[1]] });
    await settle();
    expect(steered).toEqual(["First?: blue"]);
    expect(reported[1]).toMatchObject({ kind: "question_closed", outcome: "answered" });
  });

  it("gives the text of a question that waits for another, and its card later without the text", async () => {
    const { show, desk, reported, given, steered } = benchTurnQuestions();
    show(codexCard("First?"));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(show(codexCard("Second?"))).toEqual(SECOND_TEXT);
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
    expect(steered).toEqual(["One", `Second?\n${DEFAULT_ANSWER}`]);
    expect(given).toEqual([]);
    // None is open any more.
    expect(show(codexCard("Third?"))).toEqual([]);
  });

  it("tells Codex to decide at the end of the wait, once the card says so; a refusal changes nothing", async () => {
    const logs = spyOnLogs();
    const { show, reported, steered, refuseSteers } = benchTurnQuestions();
    refuseSteers();
    show(codexCard("First?"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(steered).toEqual([`First?\n${DEFAULT_ANSWER}`]);
    expect(reported.slice(1)).toMatchObject([{ kind: "question_closed", outcome: "timed_out" }]);
    expect(logs()).toHaveLength(1);
    expect(logs()[0]).not.toContain("private");
  });

  it("gives the text and tells Codex to decide at once when the agent never asks", async () => {
    const { show, reported, steered } = benchTurnQuestions({ isAsking: false });
    expect(show(codexCard("First?"))).toEqual(FIRST_TEXT);
    await settle();
    expect(steered).toEqual([`First?\n${DEFAULT_ANSWER}`]);
    expect(reported).toEqual([]);
  });

  it.each(["closed", "stopped", "over"])("only gives the text once %s", async (how) => {
    for (const isAsking of [true, false]) {
      const { questions, show, reported, steered, stop, endTurn } = benchTurnQuestions({
        isAsking,
      });
      if (how === "closed") {
        await questions.close();
      } else if (how === "stopped") {
        stop.abort();
      } else {
        endTurn();
      }
      expect(show(codexCard("First?"))).toEqual(FIRST_TEXT);
      await settle();
      expect(steered).toEqual([]);
      expect(reported).toEqual([]);
    }
  });

  it("gives the text and tells Codex to decide when the card is refused", async () => {
    const logs = spyOnLogs();
    const { show, given, steered } = benchTurnQuestions({ isReportRefused: true });
    expect(show(codexCard("First?"))).toEqual([]);
    await settle();
    expect(given).toEqual(FIRST_TEXT);
    expect(steered).toEqual([`First?\n${DEFAULT_ANSWER}`]);
    expect(logs()).toHaveLength(1);
    expect(logs()[0]).not.toContain("private");
  });

  it("gives the text of a question that its card cuts, before the card opens", async () => {
    const { questions, reported, steered } = benchTurnQuestions();
    const shown = questions.show({ ...codexCard("First?"), isWhole: false });
    const kinds: string[] = [];
    for (const event of shown) {
      expect(reported).toEqual([]);
      kinds.push(event.kind);
    }
    expect(kinds).toEqual(["text_delta"]);
    expect(reported).toMatchObject([{ kind: "question_asked" }]);
    await settle();
    expect(steered).toEqual([]);
  });

  it("opens no card when the turn is stopped while the text before it is read", () => {
    const { questions, reported, stop } = benchTurnQuestions();
    for (const event of questions.show({ ...codexCard("First?"), isWhole: false })) {
      expect(event.kind).toBe("text_delta");
      stop.abort();
    }
    expect(reported).toEqual([]);
  });

  it("tells Codex once to decide when it did not take the reply", async () => {
    const logs = spyOnLogs();
    const { show, desk, reported, steered, refuseSteers } = benchTurnQuestions();
    refuseSteers();
    show(codexCard("First?"));
    desk.answer(lastQuestionId(reported), { kind: "message", text: "private reply" });
    await settle();
    expect(reported[1]).toMatchObject({ outcome: "cancelled" });
    expect(steered).toEqual(["private reply", `First?\n${DEFAULT_ANSWER}`]);
    expect(logs().join()).not.toMatch(/private|First/);
  });

  it.each(["closed", "stopped", "over"])(
    "tells nothing more to Codex when it did not take the reply of a turn %s",
    async (how) => {
      spyOnLogs();
      const { questions, show, desk, reported, steered, stop, endTurn, holdSteers } =
        benchTurnQuestions();
      const verdict = holdSteers();
      show(codexCard("First?"));
      desk.answer(lastQuestionId(reported), { kind: "message", text: "One" });
      if (how === "closed") {
        void questions.close();
      } else if (how === "stopped") {
        stop.abort();
      } else {
        endTurn();
      }
      verdict.reject(new Error("no active turn"));
      await settle();
      expect(steered).toEqual(["One"]);
      expect(reported[1]).toMatchObject({ outcome: "cancelled" });
    },
  );
});
