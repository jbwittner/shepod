import { getEventListeners } from "node:events";

import type { AgentEvent, QuestionReply } from "@jbwittner/shepod-common";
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

const REPLY: QuestionReply = { kind: "choices", choices: [[1]] };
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

  it("resolves and asks the next question, even if the end cannot be reported", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    onTestFinished(() => {
      output.mockRestore();
    });
    desk = new QuestionDesk(30, reportOnlyAsked(events));
    const onResult = vi.fn<(result: unknown) => void>();
    void desk.ask([QUESTION], signal).then(onResult);
    void desk.ask([NEXT_QUESTION], signal);
    expect(() => {
      desk.answer(lastQuestionId(events), REPLY);
    }).not.toThrow();
    await settle();
    expect(onResult.mock.calls).toEqual([[{ outcome: "answered", reply: REPLY }]]);
    expect(events[1]).toMatchObject({ kind: "question_asked", questions: [NEXT_QUESTION] });
    expect(vi.getTimerCount()).toBe(1);
    expect(output).toHaveBeenCalledTimes(1);
  });

  it("resolves with what was reported, even if the signal is aborted during that report", async () => {
    const controller = new AbortController();
    desk = new QuestionDesk(30, (event) => {
      events.push(event);
      if (event.kind === "question_closed") {
        controller.abort();
      }
    });
    const result = desk.ask([QUESTION], controller.signal);
    desk.answer(lastQuestionId(events), REPLY);
    await expect(result).resolves.toEqual({ outcome: "answered", reply: REPLY });
    expect(events).toHaveLength(2);
  });

  describe("with a delivery", () => {
    /** A delivery that the test ends, and what it was given. */
    function heldDelivery(): {
      deliver: (reply: QuestionReply) => Promise<void>;
      replies: QuestionReply[];
      accept: () => void;
      refuse: () => void;
    } {
      const verdict = Promise.withResolvers<undefined>();
      const replies: QuestionReply[] = [];
      return {
        deliver: async (reply) => {
          replies.push(reply);
          await verdict.promise;
        },
        replies,
        accept: () => {
          verdict.resolve(undefined);
        },
        refuse: () => {
          verdict.reject(new RangeError("secret reason"));
        },
      };
    }

    it("reports the reply only once it is delivered; the time stops, and a second reply is ignored", async () => {
      const { deliver, replies, accept } = heldDelivery();
      const result = desk.ask([QUESTION], signal, deliver);
      const questionId = lastQuestionId(events);
      await vi.advanceTimersByTimeAsync(29_999);
      desk.answer(questionId, REPLY);
      desk.answer(questionId, { kind: "message", text: "Neither" });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(replies).toEqual([REPLY]);
      expect(events).toHaveLength(1);
      accept();
      await expect(result).resolves.toEqual({ outcome: "answered", reply: REPLY });
      expect(events.slice(1)).toEqual([
        { kind: "question_closed", questionId, outcome: "answered", reply: REPLY },
      ]);
      expect(vi.getTimerCount()).toBe(0);
      expect(getEventListeners(signal, "abort")).toHaveLength(0);
    });

    it("cancels a question whose reply is refused, then opens the next one with its whole time", async () => {
      const logs = spyOnLogs();
      onTestFinished(() => {
        vi.restoreAllMocks();
      });
      const { deliver, refuse } = heldDelivery();
      const first = desk.ask([QUESTION], signal, deliver);
      const second = desk.ask([NEXT_QUESTION], signal);
      const questionId = lastQuestionId(events);
      await vi.advanceTimersByTimeAsync(20_000);
      desk.answer(questionId, { kind: "message", text: "private words" });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(events).toHaveLength(1);
      refuse();
      await expect(first).resolves.toEqual({ outcome: "cancelled" });
      expect(events.slice(1)).toMatchObject([
        { kind: "question_closed", questionId, outcome: "cancelled" },
        { kind: "question_asked", questions: [NEXT_QUESTION] },
      ]);
      expect(events[1]).not.toHaveProperty("reply");
      await vi.advanceTimersByTimeAsync(29_999);
      expect(events).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(1);
      await expect(second).resolves.toEqual({ outcome: "timed_out" });
      expect(logs()).toHaveLength(1);
      expect(logs()[0]).toContain("RangeError");
      expect(logs()[0]).not.toMatch(/secret|private/);
    });

    it("cancels a question whose delivery throws at once", async () => {
      spyOnLogs();
      onTestFinished(() => {
        vi.restoreAllMocks();
      });
      const result = desk.ask([QUESTION], signal, () => {
        throw new Error("broken");
      });
      expect(() => {
        desk.answer(lastQuestionId(events), REPLY);
      }).not.toThrow();
      await expect(result).resolves.toEqual({ outcome: "cancelled" });
    });
  });
});
