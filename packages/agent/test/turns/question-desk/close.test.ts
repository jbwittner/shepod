import { getEventListeners } from "node:events";

import type { AgentEvent } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { QuestionDesk } from "../../../src/turns/question-desk.ts";
import { lastQuestionId, NEXT_QUESTION, QUESTION } from "../../helpers.ts";

const CANCELLED = { outcome: "cancelled" };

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

describe("QuestionDesk.close", () => {
  it("cancels and reports the open question, and cancels those that wait without a report", async () => {
    const results = [
      desk.ask([QUESTION], signal),
      desk.ask([NEXT_QUESTION], signal),
      desk.ask([QUESTION], signal),
    ];
    const questionId = lastQuestionId(events);
    desk.close();
    await expect(Promise.all(results)).resolves.toEqual([CANCELLED, CANCELLED, CANCELLED]);
    expect(events.slice(1)).toEqual([
      { kind: "question_closed", questionId, outcome: "cancelled" },
    ]);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(signal, "abort")).toHaveLength(0);
  });

  it("cancels at once a question asked afterwards, without a report", async () => {
    desk.close();
    await expect(desk.ask([QUESTION], signal)).resolves.toEqual(CANCELLED);
    expect(events).toEqual([]);
    expect(getEventListeners(signal, "abort")).toHaveLength(0);
  });

  it("does nothing more when called again", () => {
    void desk.ask([QUESTION], signal);
    desk.close();
    desk.close();
    expect(events).toHaveLength(2);
  });
});
