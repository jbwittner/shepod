import { describe, expect, it } from "vitest";

import { applyEvent } from "../../src/lib/conversation-view.ts";
import { eventOf, FIRST_TURN, SECOND_TURN, viewOf } from "../helpers.ts";

const MESSAGE = { kind: "user_message", turnId: FIRST_TURN, text: "Hello" } as const;
const STARTED = { kind: "turn_started", turnId: FIRST_TURN } as const;
const TOOL = {
  kind: "tool_started",
  turnId: FIRST_TURN,
  toolUseId: "tool-1",
  name: "Bash",
  summary: "ls",
} as const;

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
      { kind: "tool", toolUseId: "tool-1", name: "Bash", summary: "ls", state: "running" },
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
});
