import { getEventListeners } from "node:events";

import type { AgentEvent, QuestionReply } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { QuestionDesk } from "../../../src/turns/question-desk.ts";
import { lastQuestionId, NEXT_QUESTION, QUESTION, settle } from "../../helpers.ts";

const REPLY: QuestionReply = { kind: "choices", choices: [["SQLite"]] };
const UNKNOWN_ID = "0b6f3c1e-6a53-4c39-9a53-0d2f3b8d1cff";

let events: AgentEvent[];
let signal: AbortSignal;
let desk: QuestionDesk;

beforeEach(() => {
  vi.useFakeTimers();
  events = [];
  signal = new AbortController().signal;
  desk = new QuestionDesk(30, (event) => {
    events.push(event);
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("QuestionDesk.answer", () => {
  it("reports the reply, then resolves the question with it, and leaves nothing behind", async () => {
    const onResult = vi.fn<(result: unknown) => void>();
    void desk.ask([QUESTION], signal).then(onResult);
    const questionId = lastQuestionId(events);
    desk.answer(questionId, REPLY);
    expect(events[1]).toEqual({
      kind: "question_closed",
      questionId,
      outcome: "answered",
      reply: REPLY,
    });
    expect(onResult).not.toHaveBeenCalled();
    await settle();
    expect(onResult.mock.calls).toEqual([[{ outcome: "answered", reply: REPLY }]]);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(signal, "abort")).toHaveLength(0);
  });

  it("does nothing for an unknown question", () => {
    desk.answer(UNKNOWN_ID, REPLY);
    void desk.ask([QUESTION], signal);
    desk.answer(UNKNOWN_ID, REPLY);
    expect(events).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("does nothing for a closed question, even while the next one is open", async () => {
    const first = desk.ask([QUESTION], signal);
    void desk.ask([NEXT_QUESTION], signal);
    const firstId = lastQuestionId(events);
    await vi.advanceTimersByTimeAsync(30_000);
    desk.answer(firstId, REPLY);
    await expect(first).resolves.toEqual({ outcome: "timed_out" });
    expect(events.map((event) => event.kind)).toEqual([
      "question_asked",
      "question_closed",
      "question_asked",
    ]);
  });
});
