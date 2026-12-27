import type { QuestionReply } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { applyEvent } from "../../src/lib/conversation-view.ts";
import {
  type EventContent,
  eventOf,
  FIRST_TURN,
  QUESTION_ID,
  questionOf,
  SECOND_TURN,
  viewOf,
} from "../helpers.ts";

const MESSAGE = { kind: "user_message", turnId: FIRST_TURN, text: "Hello" } as const;
const STARTED = { kind: "turn_started", turnId: FIRST_TURN } as const;
const TOOL = {
  kind: "tool_started",
  turnId: FIRST_TURN,
  toolUseId: "tool-1",
  name: "Bash",
  summary: "ls",
} as const;
const ASKED = {
  kind: "question_asked",
  turnId: FIRST_TURN,
  questionId: QUESTION_ID,
  questions: [questionOf()],
  timeoutSeconds: 300,
} satisfies EventContent;
const CLOSED = { kind: "question_closed", turnId: FIRST_TURN, questionId: QUESTION_ID } as const;
const REPLY = { kind: "choices", choices: [[0]] } satisfies QuestionReply;

describe("applyEvent", () => {
  it("adds a waiting turn for a message, which runs once started", () => {
    const waiting = {
      turnId: FIRST_TURN,
      message: "Hello",
      state: "waiting",
      models: [],
      blocks: [],
    };
    expect(viewOf([MESSAGE])).toEqual({ lastNumber: 1, turns: [waiting] });
    expect(viewOf([MESSAGE, STARTED])).toEqual({
      lastNumber: 2,
      turns: [{ ...waiting, state: "running" }],
    });
  });

  it("joins consecutive texts in one block, and starts another one after a tool", () => {
    const view = viewOf([
      MESSAGE,
      STARTED,
      { kind: "text", turnId: FIRST_TURN, text: "I " },
      { kind: "text", turnId: FIRST_TURN, text: "look." },
      TOOL,
      { kind: "text", turnId: FIRST_TURN, text: "Found." },
    ]);
    expect(view.turns[0]?.blocks).toEqual([
      { kind: "text", text: "I look." },
      {
        kind: "tool",
        number: 5,
        toolUseId: "tool-1",
        name: "Bash",
        summary: "ls",
        state: "running",
      },
      { kind: "text", text: "Found." },
    ]);
  });

  it("changes nothing for an event numbered at or below the last one", () => {
    const contents = [
      MESSAGE,
      STARTED,
      { kind: "text", turnId: FIRST_TURN, text: "Once" } as const,
    ];
    const view = viewOf(contents);
    let replayed = view;
    for (const [index, content] of contents.entries()) {
      replayed = applyEvent(replayed, eventOf(index + 1, content));
    }
    expect(replayed).toBe(view);
    expect(view.turns[0]?.blocks).toEqual([{ kind: "text", text: "Once" }]);
  });

  it("keeps a message sent during a turn apart, while text still goes to the first turn", () => {
    const view = viewOf([
      MESSAGE,
      STARTED,
      { kind: "text", turnId: FIRST_TURN, text: "One, " },
      { kind: "user_message", turnId: SECOND_TURN, text: "And then?" },
      { kind: "text", turnId: FIRST_TURN, text: "two." },
    ]);
    expect(view.turns).toEqual([
      {
        turnId: FIRST_TURN,
        message: "Hello",
        state: "running",
        models: [],
        blocks: [{ kind: "text", text: "One, two." }],
      },
      { turnId: SECOND_TURN, message: "And then?", state: "waiting", models: [], blocks: [] },
    ]);
  });

  it("shows the result of the tool that finished, among several", () => {
    const view = viewOf([
      MESSAGE,
      STARTED,
      TOOL,
      { ...TOOL, toolUseId: "tool-2" },
      { ...TOOL, toolUseId: "tool-3" },
      { kind: "tool_finished", turnId: FIRST_TURN, toolUseId: "tool-2", isError: true },
      { kind: "tool_finished", turnId: FIRST_TURN, toolUseId: "tool-1", isError: false },
    ]);
    expect(view.turns[0]?.blocks).toMatchObject([
      { toolUseId: "tool-1", state: "done" },
      { toolUseId: "tool-2", state: "failed" },
      { toolUseId: "tool-3", state: "running" },
    ]);
  });

  it.each([
    [{ kind: "turn_completed", turnId: FIRST_TURN }, "completed"],
    [{ kind: "turn_stopped", turnId: FIRST_TURN }, "stopped"],
    [{ kind: "turn_failed", turnId: FIRST_TURN, message: "Agent lost." }, "failed"],
  ] as const)("shows a tool still running as failed after %o", (final, state) => {
    const view = viewOf([
      MESSAGE,
      STARTED,
      { ...TOOL, toolUseId: "finished" },
      { kind: "tool_finished", turnId: FIRST_TURN, toolUseId: "finished", isError: false },
      TOOL,
      final,
    ]);
    expect(view.turns[0]?.state).toBe(state);
    expect(view.turns[0]?.blocks).toMatchObject([{ state: "done" }, { state: "failed" }]);
  });

  it("says why a turn failed, even one that never started", () => {
    const view = viewOf([
      MESSAGE,
      { kind: "turn_failed", turnId: FIRST_TURN, message: "The core restarted, turn lost." },
    ]);
    expect(view.turns[0]).toEqual({
      turnId: FIRST_TURN,
      message: "Hello",
      state: "failed",
      error: "The core restarted, turn lost.",
      models: [],
      blocks: [],
    });
  });

  it("says that the agent lost the context", () => {
    const view = viewOf([MESSAGE, STARTED, { kind: "context_lost", turnId: FIRST_TURN }]);
    expect(view.turns[0]?.blocks).toEqual([{ kind: "context_lost" }]);
  });

  it("counts an event of an unknown turn without showing it", () => {
    const view = viewOf([MESSAGE, { kind: "text", turnId: SECOND_TURN, text: "Whose?" }]);
    expect(view).toMatchObject({ lastNumber: 2, turns: [{ turnId: FIRST_TURN, blocks: [] }] });
  });

  it("keeps the finished turns and blocks as they were, so that only what changed is drawn again", () => {
    const before = viewOf([
      MESSAGE,
      STARTED,
      { kind: "turn_completed", turnId: FIRST_TURN },
      { kind: "user_message", turnId: SECOND_TURN, text: "Next" },
      { kind: "turn_started", turnId: SECOND_TURN },
      { ...TOOL, turnId: SECOND_TURN },
    ]);
    const after = applyEvent(before, eventOf(7, { kind: "text", turnId: SECOND_TURN, text: "Hi" }));
    expect(after.turns[1]?.blocks).toHaveLength(2);
    expect(after.turns[0]).toBe(before.turns[0]);
    expect(after.turns[1]?.blocks[0]).toBe(before.turns[1]?.blocks[0]);
    expect(before.turns[1]?.blocks).toHaveLength(1);
  });

  it("keeps the models of an answer, each once, without cutting its text", () => {
    const view = viewOf([
      MESSAGE,
      STARTED,
      { kind: "model_used", turnId: FIRST_TURN, model: "one" },
      { kind: "text", turnId: FIRST_TURN, text: "I " },
      { kind: "model_used", turnId: FIRST_TURN, model: "two" },
      { kind: "text", turnId: FIRST_TURN, text: "look." },
      { kind: "model_used", turnId: FIRST_TURN, model: "one" },
    ]);
    expect(view.turns[0]?.models).toEqual(["one", "two"]);
    expect(view.turns[0]?.blocks).toEqual([{ kind: "text", text: "I look." }]);
  });

  it("opens a block for a question, with the time its wait ends", () => {
    const view = viewOf([MESSAGE, STARTED, ASKED]);
    expect(view.turns[0]?.blocks).toStrictEqual([
      {
        kind: "question",
        questionId: QUESTION_ID,
        questions: [questionOf()],
        endsAt: Date.parse("2026-12-21T10:05:00.000Z"),
        state: "open",
      },
    ]);
  });

  it("gives no end to a question without a time limit", () => {
    const view = viewOf([MESSAGE, STARTED, { ...ASKED, timeoutSeconds: undefined }]);
    expect(view.turns[0]?.blocks[0]).not.toHaveProperty("endsAt");
  });

  it("starts a new text after a question", () => {
    const text = { kind: "text", turnId: FIRST_TURN, text: "So." } as const;
    const view = viewOf([MESSAGE, STARTED, text, ASKED, text]);
    expect(view.turns[0]?.blocks).toMatchObject([
      { kind: "text" },
      { kind: "question" },
      { kind: "text" },
    ]);
  });

  it("closes a question with its outcome and the reply", () => {
    const view = viewOf([
      MESSAGE,
      STARTED,
      ASKED,
      { ...CLOSED, outcome: "answered", reply: REPLY },
    ]);
    expect(view.turns[0]?.blocks[0]).toMatchObject({ state: "answered", reply: REPLY });
  });

  it.each(["timed_out", "cancelled"] as const)(
    "shows no reply for a question %s, even if one comes with it",
    (outcome) => {
      const view = viewOf([MESSAGE, STARTED, ASKED, { ...CLOSED, outcome, reply: REPLY }]);
      expect(view.turns[0]?.blocks[0]).toMatchObject({ state: outcome });
      expect(view.turns[0]?.blocks[0]).not.toHaveProperty("reply");
    },
  );

  it.each([
    { kind: "turn_completed", turnId: FIRST_TURN },
    { kind: "turn_stopped", turnId: FIRST_TURN },
    { kind: "turn_failed", turnId: FIRST_TURN, message: "Agent lost." },
  ] as const)("cancels a question still open after %o", (final) => {
    const view = viewOf([MESSAGE, STARTED, ASKED, final]);
    expect(view.turns[0]?.blocks[0]).toMatchObject({ state: "cancelled" });
  });

  it("keeps a closed question and the other blocks the same objects", () => {
    const before = viewOf([MESSAGE, STARTED, TOOL, ASKED]);
    const answer = { ...CLOSED, outcome: "answered", reply: REPLY } as const;
    const closed = applyEvent(before, eventOf(5, answer));
    const ended = applyEvent(closed, eventOf(6, { kind: "turn_completed", turnId: FIRST_TURN }));
    expect(closed.turns[0]?.blocks[0]).toBe(before.turns[0]?.blocks[0]);
    expect(closed.turns[0]?.blocks[1]).not.toBe(before.turns[0]?.blocks[1]);
    expect(ended.turns[0]?.blocks[1]).toBe(closed.turns[0]?.blocks[1]);
  });
});
