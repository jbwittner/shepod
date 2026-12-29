import type { QuestionReply } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { applyEvent } from "../../src/lib/conversation-view.ts";
import {
  attachmentOf,
  type EventContent,
  eventOf,
  FIRST_TURN,
  QUESTION_ID,
  questionOf,
  QUEUE,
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

  describe("with a sub-agent", () => {
    const AGENT = { ...TOOL, toolUseId: "a1", name: "Agent", summary: "look" } as const;
    const STEP = { ...TOOL, parentToolUseId: "a1" } as const;
    const MESSAGE_OF_IT = {
      kind: "subagent_text",
      turnId: FIRST_TURN,
      parentToolUseId: "a1",
      text: "I look.",
      isTask: false,
    } as const;
    const STEP_END = {
      kind: "tool_finished",
      turnId: FIRST_TURN,
      toolUseId: "tool-1",
      isError: false,
      parentToolUseId: "a1",
    } as const;

    it("puts its task, its messages and its tools in the block of its tool, in order", () => {
      const view = viewOf([
        MESSAGE,
        STARTED,
        AGENT,
        { ...MESSAGE_OF_IT, text: "Look at it.", isTask: true },
        MESSAGE_OF_IT,
        STEP,
        STEP_END,
        MESSAGE_OF_IT,
        MESSAGE_OF_IT,
      ]);
      const text = { kind: "text", text: "I look." };
      expect(view.turns[0]?.blocks).toMatchObject([
        {
          toolUseId: "a1",
          state: "running",
          work: {
            task: "Look at it.",
            steps: [text, { number: 6, toolUseId: "tool-1", state: "done" }, text, text],
            omittedSteps: 0,
          },
        },
      ]);
    });

    it("leaves alone the tools of the agent and the text that it goes on writing", () => {
      const text = { kind: "text", turnId: FIRST_TURN, text: "On" } as const;
      const view = viewOf([MESSAGE, STARTED, AGENT, TOOL, text, STEP, STEP_END, text]);
      expect(view.turns[0]?.blocks).toMatchObject([
        { toolUseId: "a1", work: { steps: [{ state: "done" }] } },
        { toolUseId: "tool-1", state: "running" },
        { kind: "text", text: "OnOn" },
      ]);
    });

    it("says how many steps are missing, and shows as failed those that its end cut", () => {
      const end = { ...STEP_END, toolUseId: "a1", parentToolUseId: undefined, omittedSteps: 4 };
      const view = viewOf([MESSAGE, STARTED, AGENT, STEP, end]);
      expect(view.turns[0]?.blocks).toMatchObject([
        { state: "done", work: { steps: [{ state: "failed" }], omittedSteps: 4 } },
      ]);
    });

    it("shows as failed the steps that the end of the turn cut", () => {
      const stopped = { kind: "turn_stopped", turnId: FIRST_TURN } as const;
      const view = viewOf([MESSAGE, STARTED, AGENT, STEP, stopped]);
      expect(view.turns[0]?.blocks).toMatchObject([
        { state: "failed", work: { steps: [{ state: "failed" }] } },
      ]);
    });

    it("keeps the same objects for the other blocks and the other steps", () => {
      const before = viewOf([MESSAGE, STARTED, TOOL, AGENT, MESSAGE_OF_IT]);
      const after = applyEvent(before, eventOf(6, STEP));
      const [firstTool, agent] = before.turns[0]?.blocks ?? [];
      const [sameTool, changedAgent] = after.turns[0]?.blocks ?? [];
      expect(sameTool).toBe(firstTool);
      expect(changedAgent).not.toBe(agent);
      expect(agent).toMatchObject({ work: { steps: [{ kind: "text" }] } });
    });

    it("ignores a step whose sub-agent, or whose start, is not known", () => {
      const view = viewOf([MESSAGE, STARTED, STEP, MESSAGE_OF_IT, AGENT, STEP_END]);
      expect(view.turns[0]?.blocks).toMatchObject([{ toolUseId: "a1", state: "running" }]);
      expect(view.turns[0]?.blocks).toHaveLength(1);
    });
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

  it("shows the files of a message", () => {
    const attachments = [attachmentOf()];
    const view = viewOf([{ ...MESSAGE, attachments }]);
    expect(view.turns[0]?.attachments).toEqual(attachments);
    expect(viewOf([MESSAGE]).turns[0]).not.toHaveProperty("attachments");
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

  it("cancels a waiting message, and leaves the other turns the same objects", () => {
    const before = viewOf(QUEUE);
    const cancelled = { kind: "turn_cancelled", turnId: SECOND_TURN, stopOf: FIRST_TURN } as const;
    const after = applyEvent(before, eventOf(4, cancelled));
    expect(after.lastNumber).toBe(4);
    expect(after.turns[1]).toEqual({ ...before.turns[1], state: "cancelled" });
    expect(after.turns[0]).toBe(before.turns[0]);
  });
});
