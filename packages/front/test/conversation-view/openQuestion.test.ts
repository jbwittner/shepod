import { describe, expect, it } from "vitest";

import { EMPTY_VIEW, openQuestion } from "../../src/lib/conversation-view.ts";
import { type EventContent, FIRST_TURN, QUESTION_ID, questionOf, viewOf } from "../helpers.ts";

const MESSAGE = { kind: "user_message", turnId: FIRST_TURN, text: "Hello" } as const;
const STARTED = { kind: "turn_started", turnId: FIRST_TURN } as const;
const ASKED = {
  kind: "question_asked",
  turnId: FIRST_TURN,
  questionId: QUESTION_ID,
  questions: [questionOf()],
} satisfies EventContent;

describe("openQuestion", () => {
  it("gives the question the running turn waits on", () => {
    const view = viewOf([MESSAGE, STARTED, ASKED]);
    expect(openQuestion(view)).toEqual({ turnId: FIRST_TURN, block: view.turns[0]?.blocks[0] });
    expect(openQuestion(view)?.block.questionId).toBe(QUESTION_ID);
  });

  it("gives the question still when text and tools follow it, as with Codex", () => {
    const text = { kind: "text", turnId: FIRST_TURN, text: "Meanwhile" } as const;
    const tool = {
      kind: "tool_started",
      turnId: FIRST_TURN,
      toolUseId: "tool-1",
      name: "Bash",
      summary: "pnpm build",
    } as const;
    const view = viewOf([MESSAGE, STARTED, ASKED, text, tool]);
    expect(openQuestion(view)?.block.questionId).toBe(QUESTION_ID);
  });

  it("is undefined without a question", () => {
    expect(openQuestion(EMPTY_VIEW)).toBeUndefined();
    expect(openQuestion(viewOf([MESSAGE, STARTED]))).toBeUndefined();
  });

  it("is undefined once the question is closed", () => {
    const closed = {
      kind: "question_closed",
      turnId: FIRST_TURN,
      questionId: QUESTION_ID,
      outcome: "timed_out",
    } as const;
    expect(openQuestion(viewOf([MESSAGE, STARTED, ASKED, closed]))).toBeUndefined();
  });

  it("is undefined when no turn runs", () => {
    const stopped = { kind: "turn_stopped", turnId: FIRST_TURN } as const;
    expect(openQuestion(viewOf([MESSAGE, ASKED]))).toBeUndefined();
    expect(openQuestion(viewOf([MESSAGE, STARTED, ASKED, stopped]))).toBeUndefined();
  });
});
