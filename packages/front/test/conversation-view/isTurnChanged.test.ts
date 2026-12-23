import { describe, expect, it } from "vitest";

import { EMPTY_VIEW, isTurnChanged } from "../../src/lib/conversation-view.ts";
import {
  type EventContent,
  FIRST_TURN,
  QUESTION_ID,
  questionOf,
  SECOND_TURN,
  viewOf,
} from "../helpers.ts";

const MESSAGE = { kind: "user_message", turnId: FIRST_TURN, text: "Hello" } as const;
const STARTED = { kind: "turn_started", turnId: FIRST_TURN } as const;
const TEXT = { kind: "text", turnId: FIRST_TURN, text: "Hi" } as const;
const ASKED = {
  kind: "question_asked",
  turnId: FIRST_TURN,
  questionId: QUESTION_ID,
  questions: [questionOf()],
} satisfies EventContent;
const CLOSED = {
  kind: "question_closed",
  turnId: FIRST_TURN,
  questionId: QUESTION_ID,
  outcome: "timed_out",
} as const;
const COMPLETED = { kind: "turn_completed", turnId: FIRST_TURN } as const;

describe("isTurnChanged", () => {
  it("is true when a turn started, and when it ended", () => {
    expect(isTurnChanged(viewOf([MESSAGE]), viewOf([MESSAGE, STARTED]))).toBe(true);
    const ended = viewOf([MESSAGE, STARTED, COMPLETED]);
    expect(isTurnChanged(viewOf([MESSAGE, STARTED]), ended)).toBe(true);
  });

  it("is true when a turn started and ended between the two views", () => {
    const ended = viewOf([MESSAGE, STARTED, COMPLETED]);
    expect(isTurnChanged(viewOf([MESSAGE]), ended)).toBe(true);
    expect(isTurnChanged(EMPTY_VIEW, ended)).toBe(true);
  });

  it("is false when the answer only grew, or a message only waits", () => {
    const running = viewOf([MESSAGE, STARTED]);
    const next = { kind: "user_message", turnId: SECOND_TURN, text: "And then?" } as const;
    expect(isTurnChanged(running, viewOf([MESSAGE, STARTED, TEXT]))).toBe(false);
    expect(isTurnChanged(running, viewOf([MESSAGE, STARTED, next]))).toBe(false);
  });

  it("is true when a question opened, and when it closed", () => {
    const running = viewOf([MESSAGE, STARTED]);
    const asking = viewOf([MESSAGE, STARTED, ASKED]);
    const closed = viewOf([MESSAGE, STARTED, ASKED, CLOSED]);
    expect(isTurnChanged(running, asking)).toBe(true);
    expect(isTurnChanged(asking, closed)).toBe(true);
    expect(isTurnChanged(running, closed)).toBe(true);
  });

  it("is false when the answer grows after a question", () => {
    const closed = viewOf([MESSAGE, STARTED, ASKED, CLOSED]);
    expect(isTurnChanged(closed, viewOf([MESSAGE, STARTED, ASKED, CLOSED, TEXT]))).toBe(false);
  });
});
