import { getEventListeners } from "node:events";

import type { AgentEvent } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { QuestionDesk } from "../../../src/turns/question-desk.ts";
import { lastQuestionId, NEXT_QUESTION, QUESTION, reportOnlyAsked, settle } from "../../helpers.ts";

const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

let events: AgentEvent[];
let signal: AbortSignal;

/** Keeps what the desk reports; refuses a list without questions, as the contract does. */
function report(event: AgentEvent): void {
  if (event.kind === "question_asked" && event.questions.length === 0) {
    throw new TypeError("no questions");
  }
  events.push(event);
}

beforeEach(() => {
  vi.useFakeTimers();
  events = [];
  signal = new AbortController().signal;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("QuestionDesk.ask", () => {
  it("reports the questions with a new identifier and the time to answer", () => {
    const desk = new QuestionDesk(300, report);
    void desk.ask([QUESTION, NEXT_QUESTION], signal);
    expect(events).toEqual([
      {
        kind: "question_asked",
        questionId: expect.stringMatching(UUID_PATTERN) as string,
        questions: [QUESTION, NEXT_QUESTION],
        timeoutSeconds: 300,
      },
    ]);
  });

  it("gives no time and starts no timer without a limit", () => {
    const desk = new QuestionDesk("never", report);
    void desk.ask([QUESTION], signal);
    expect(events).toHaveLength(1);
    expect(events[0]).not.toHaveProperty("timeoutSeconds");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports the end of the wait then resolves with it, not a millisecond before", async () => {
    const desk = new QuestionDesk(30, report);
    const onResult = vi.fn<(result: unknown) => void>(() => {
      expect(events).toHaveLength(2);
    });
    void desk.ask([QUESTION], signal).then(onResult);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(events).toHaveLength(1);
    expect(onResult).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const questionId = lastQuestionId(events);
    expect(events[1]).toEqual({ kind: "question_closed", questionId, outcome: "timed_out" });
    expect(onResult.mock.calls).toEqual([[{ outcome: "timed_out" }]]);
    expect(getEventListeners(signal, "abort")).toHaveLength(0);
  });

  it("asks a second question once the first is closed, and its wait starts then", async () => {
    const desk = new QuestionDesk(30, report);
    const first = desk.ask([QUESTION], signal);
    const second = desk.ask([NEXT_QUESTION], signal);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(events).toHaveLength(1);
    const firstId = lastQuestionId(events);
    desk.answer(firstId, { kind: "message", text: "SQLite" });
    await expect(first).resolves.toMatchObject({ outcome: "answered" });
    expect(events.map((event) => event.kind)).toEqual([
      "question_asked",
      "question_closed",
      "question_asked",
    ]);
    expect(events[2]).toMatchObject({ questions: [NEXT_QUESTION] });
    expect(lastQuestionId(events)).not.toBe(firstId);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(events).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    await expect(second).resolves.toEqual({ outcome: "timed_out" });
  });

  it("cancels the open question when its signal is aborted, then asks the next one", async () => {
    const desk = new QuestionDesk(30, report);
    const controller = new AbortController();
    const first = desk.ask([QUESTION], controller.signal);
    void desk.ask([NEXT_QUESTION], signal);
    const questionId = lastQuestionId(events);
    controller.abort();
    await expect(first).resolves.toEqual({ outcome: "cancelled" });
    expect(events.slice(1)).toMatchObject([
      { kind: "question_closed", questionId, outcome: "cancelled" },
      { kind: "question_asked", questions: [NEXT_QUESTION] },
    ]);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("cancels a question that waits when its signal is aborted, and never reports it", async () => {
    const desk = new QuestionDesk(30, report);
    const controller = new AbortController();
    void desk.ask([QUESTION], signal);
    const second = desk.ask([NEXT_QUESTION], controller.signal);
    void desk.ask([QUESTION, NEXT_QUESTION], signal);
    controller.abort();
    await expect(second).resolves.toEqual({ outcome: "cancelled" });
    expect(events).toHaveLength(1);
    desk.answer(lastQuestionId(events), { kind: "message", text: "SQLite" });
    expect(events).toHaveLength(3);
    expect(events[2]).toMatchObject({ questions: [QUESTION, NEXT_QUESTION] });
  });

  it("does not ask the next question when the same signal cancels both", async () => {
    const desk = new QuestionDesk(30, report);
    const controller = new AbortController();
    const first = desk.ask([QUESTION], controller.signal);
    const second = desk.ask([NEXT_QUESTION], controller.signal);
    controller.abort();
    await expect(Promise.all([first, second])).resolves.toEqual([
      { outcome: "cancelled" },
      { outcome: "cancelled" },
    ]);
    expect(events.map((event) => event.kind)).toEqual(["question_asked", "question_closed"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is cancelled at once, without a report, when its signal is already aborted", async () => {
    const desk = new QuestionDesk(30, report);
    await expect(desk.ask([QUESTION], AbortSignal.abort())).resolves.toEqual({
      outcome: "cancelled",
    });
    expect(events).toEqual([]);
  });

  it("rejects a question that cannot be reported, and leaves nothing behind", async () => {
    const desk = new QuestionDesk(30, report);
    await expect(desk.ask([], signal)).rejects.toThrow("no questions");
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(signal, "abort")).toHaveLength(0);
  });

  it("goes on to the next question when one that waited cannot be reported", async () => {
    const desk = new QuestionDesk(30, report);
    void desk.ask([QUESTION], signal);
    const onError = vi.fn<(error: unknown) => void>();
    desk.ask([], signal).catch(onError);
    void desk.ask([NEXT_QUESTION], signal);
    desk.answer(lastQuestionId(events), { kind: "message", text: "SQLite" });
    await settle();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(events[2]).toMatchObject({ kind: "question_asked", questions: [NEXT_QUESTION] });
  });

  it("closes the question when the desk is closed while it is reported", async () => {
    const desk = new QuestionDesk("never", (event) => {
      events.push(event);
      if (event.kind === "question_asked") {
        desk.close();
      }
    });
    const onResult = vi.fn<(result: unknown) => void>();
    void desk.ask([QUESTION], signal).then(onResult);
    await settle();
    expect(onResult.mock.calls).toEqual([[{ outcome: "cancelled" }]]);
    expect(events.map((event) => event.kind)).toEqual(["question_asked", "question_closed"]);
  });

  it("closes the question aborted while it is reported, then asks the next one", async () => {
    const controller = new AbortController();
    const desk = new QuestionDesk(30, (event) => {
      events.push(event);
      controller.abort();
    });
    const onResult = vi.fn<(result: unknown) => void>();
    void desk.ask([QUESTION], controller.signal).then(onResult);
    void desk.ask([NEXT_QUESTION], signal);
    await settle();
    expect(onResult.mock.calls).toEqual([[{ outcome: "cancelled" }]]);
    expect(events).toMatchObject([
      { kind: "question_asked", questions: [QUESTION] },
      { kind: "question_closed", outcome: "cancelled" },
      { kind: "question_asked", questions: [NEXT_QUESTION] },
    ]);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("keeps waiting a question asked while another is reported", async () => {
    const onNextResult = vi.fn<(result: unknown) => void>();
    const desk = new QuestionDesk("never", (event) => {
      events.push(event);
      if (events.length === 1) {
        void desk.ask([NEXT_QUESTION], signal).then(onNextResult);
      }
    });
    const reply = { kind: "message" as const, text: "SQLite" };
    void desk.ask([QUESTION], signal);
    expect(events).toMatchObject([{ kind: "question_asked", questions: [QUESTION] }]);
    desk.answer(lastQuestionId(events), reply);
    expect(events[2]).toMatchObject({ kind: "question_asked", questions: [NEXT_QUESTION] });
    desk.answer(lastQuestionId(events), reply);
    await settle();
    expect(onNextResult.mock.calls).toEqual([[{ outcome: "answered", reply }]]);
  });

  it("resolves at the end of the wait and asks the next question, even if that end cannot be reported", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    onTestFinished(() => {
      output.mockRestore();
    });
    const desk = new QuestionDesk(30, reportOnlyAsked(events));
    const onResult = vi.fn<(result: unknown) => void>();
    void desk.ask([QUESTION], signal).then(onResult);
    void desk.ask([NEXT_QUESTION], signal);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(onResult.mock.calls).toEqual([[{ outcome: "timed_out" }]]);
    expect(events[1]).toMatchObject({ kind: "question_asked", questions: [NEXT_QUESTION] });
    expect(output).toHaveBeenCalledTimes(1);
    expect(output.mock.calls[0]?.[0]).toContain('"level":"error"');
    expect(output.mock.calls[0]?.[0]).toContain("RangeError");
    expect(output.mock.calls[0]?.[0]).not.toContain("secret");
  });

  it("never delivers a question that nobody answers in time, nor one that is aborted", async () => {
    const desk = new QuestionDesk(30, report);
    const deliver = vi.fn(() => Promise.resolve());
    const controller = new AbortController();
    const first = desk.ask([QUESTION], signal, deliver);
    const second = desk.ask([NEXT_QUESTION], controller.signal, deliver);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(first).resolves.toEqual({ outcome: "timed_out" });
    controller.abort();
    await expect(second).resolves.toEqual({ outcome: "cancelled" });
    expect(deliver).not.toHaveBeenCalled();
  });

  it("cancels a question aborted while its reply is delivered, whatever comes of it", async () => {
    const desk = new QuestionDesk(30, report);
    const delivery = Promise.withResolvers<undefined>();
    const controller = new AbortController();
    const result = desk.ask([QUESTION], controller.signal, () => delivery.promise);
    desk.answer(lastQuestionId(events), { kind: "message", text: "SQLite" });
    controller.abort();
    delivery.resolve(undefined);
    await expect(result).resolves.toEqual({ outcome: "cancelled" });
    await settle();
    expect(events).toHaveLength(2);
  });
});
