import { getEventListeners } from "node:events";

import type { AgentEvent } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { QuestionDesk } from "../../../src/turns/question-desk.ts";
import {
  lastQuestionId,
  NEXT_QUESTION,
  QUESTION,
  reportOnlyAsked,
  settle,
  spyOnLogs,
} from "../../helpers.ts";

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

  it("cancels every question, even if the end of the open one cannot be reported", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    onTestFinished(() => {
      output.mockRestore();
    });
    desk = new QuestionDesk(30, reportOnlyAsked(events));
    const results = [desk.ask([QUESTION], signal), desk.ask([NEXT_QUESTION], signal)];
    expect(() => {
      desk.close();
    }).not.toThrow();
    await expect(Promise.all(results)).resolves.toEqual([CANCELLED, CANCELLED]);
    expect(events).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(signal, "abort")).toHaveLength(0);
    expect(output).toHaveBeenCalledTimes(1);
  });

  it.each(["accepted", "refused"])(
    "cancels once a question whose reply is being delivered, even if it is %s later",
    async (verdict) => {
      const logs = spyOnLogs();
      onTestFinished(() => {
        vi.restoreAllMocks();
      });
      const delivery = Promise.withResolvers<undefined>();
      const result = desk.ask([QUESTION], signal, () => delivery.promise);
      const questionId = lastQuestionId(events);
      desk.answer(questionId, { kind: "choices", choices: [[1]] });
      desk.close();
      if (verdict === "accepted") {
        delivery.resolve(undefined);
      } else {
        delivery.reject(new Error("too late"));
      }
      await expect(result).resolves.toEqual(CANCELLED);
      await settle();
      expect(events.slice(1)).toEqual([
        { kind: "question_closed", questionId, outcome: "cancelled" },
      ]);
      expect(logs()).toEqual([]);
      expect(getEventListeners(signal, "abort")).toHaveLength(0);
    },
  );
});
