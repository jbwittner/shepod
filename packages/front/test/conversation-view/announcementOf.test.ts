import { describe, expect, it } from "vitest";

import { announcementOf, EMPTY_VIEW } from "../../src/lib/conversation-view.ts";
import {
  type EventContent,
  FIRST_TURN,
  QUESTION_ID,
  questionOf,
  QUEUE,
  SECOND_TURN,
  viewOf,
} from "../helpers.ts";

const MESSAGE = { kind: "user_message", turnId: FIRST_TURN, text: "Hello" } as const;
const STARTED = { kind: "turn_started", turnId: FIRST_TURN } as const;
const TEXT = { kind: "text", turnId: FIRST_TURN, text: "Hi" } as const;
const COMPLETED = { kind: "turn_completed", turnId: FIRST_TURN } as const;

describe("announcementOf", () => {
  it("is empty before the first turn starts", () => {
    expect(announcementOf(EMPTY_VIEW)).toBe("");
    expect(announcementOf(viewOf([MESSAGE]))).toBe("");
  });

  it("says that the agent answers, never what it answers", () => {
    expect(announcementOf(viewOf([MESSAGE, STARTED, TEXT]))).toBe("The agent is answering.");
  });

  it("says that the agent asks a question while one is open", () => {
    const asked = {
      kind: "question_asked",
      turnId: FIRST_TURN,
      questionId: QUESTION_ID,
      questions: [questionOf()],
    } satisfies EventContent;
    const closed = {
      kind: "question_closed",
      turnId: FIRST_TURN,
      questionId: QUESTION_ID,
      outcome: "timed_out",
    } as const;
    expect(announcementOf(viewOf([MESSAGE, STARTED, asked]))).toBe("The agent asks a question.");
    expect(announcementOf(viewOf([MESSAGE, STARTED, asked, closed]))).toBe(
      "The agent is answering.",
    );
  });

  it("says how the turn ended", () => {
    const stopped = { kind: "turn_stopped", turnId: FIRST_TURN } as const;
    const failed = { kind: "turn_failed", turnId: FIRST_TURN, message: "No credit." } as const;
    expect(announcementOf(viewOf([MESSAGE, STARTED, COMPLETED]))).toBe("The answer is complete.");
    expect(announcementOf(viewOf([MESSAGE, STARTED, stopped]))).toBe("The turn is stopped.");
    expect(announcementOf(viewOf([MESSAGE, STARTED, failed]))).toBe("The turn failed: No credit.");
  });

  it("is about the last turn that started, not about a message that waits", () => {
    const next = { kind: "user_message", turnId: SECOND_TURN, text: "And then?" } as const;
    const nextStarted = { kind: "turn_started", turnId: SECOND_TURN } as const;
    const waiting = viewOf([MESSAGE, STARTED, COMPLETED, next]);
    const running = viewOf([MESSAGE, STARTED, COMPLETED, next, nextStarted]);
    expect(announcementOf(waiting)).toBe("The answer is complete.");
    expect(announcementOf(running)).toBe("The agent is answering.");
  });

  it("is still about the turn that runs once a later message is cancelled", () => {
    const view = viewOf([...QUEUE, { kind: "turn_cancelled", turnId: SECOND_TURN }]);
    expect(announcementOf(view)).toBe("The agent is answering.");
  });
});
