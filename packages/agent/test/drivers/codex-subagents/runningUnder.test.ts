import { describe, expect, it } from "vitest";

import { CodexSubagents } from "../../../src/drivers/codex-subagents.ts";
import { codexNaming, codexTurnOf } from "../../helpers.ts";

const STARTED = "turn/started";
const COMPLETED = "turn/completed";
const ITEM = "item/started";

describe("CodexSubagents.runningUnder", () => {
  it("gives the turns of the sub-agents that a thread named, from their start to their end", () => {
    const subagents = new CodexSubagents();
    subagents.receive(ITEM, codexNaming("main", "child", "/root/review"));
    expect(subagents.runningUnder("main")).toEqual([]);
    subagents.receive(STARTED, codexTurnOf("child", "turn-c"));
    expect(subagents.runningUnder("main")).toEqual([
      { threadId: "child", turnId: "turn-c", task: "review", parentThreadId: "main" },
    ]);
    subagents.receive(COMPLETED, codexTurnOf("child", "turn-c", "completed"));
    expect(subagents.runningUnder("main")).toEqual([]);
  });

  it("gives those of a sub-agent too, with the thread that named them first, even if two name each other", () => {
    const subagents = new CodexSubagents();
    subagents.receive(ITEM, codexNaming("main", "child", "/root/review"));
    subagents.receive(ITEM, codexNaming("child", "inner", "/root/review/look"));
    subagents.receive(ITEM, codexNaming("inner", "child", "/root/review"));
    subagents.receive(ITEM, codexNaming("child", "main", "/root"));
    subagents.receive(STARTED, codexTurnOf("main", "turn-m"));
    subagents.receive(STARTED, codexTurnOf("inner", "turn-i"));
    expect(subagents.runningUnder("main")).toEqual([
      { threadId: "inner", turnId: "turn-i", task: "look", parentThreadId: "child" },
    ]);
  });

  it("finds a sub-agent that is named once it runs, and never one of another thread", () => {
    const subagents = new CodexSubagents();
    subagents.receive(STARTED, codexTurnOf("child", "turn-c"));
    subagents.receive(STARTED, codexTurnOf("stranger", "turn-s"));
    subagents.receive(ITEM, codexNaming("other", "stranger", "/root/x"));
    subagents.receive(ITEM, codexNaming("main", "child", "/root/review"));
    expect(subagents.runningUnder("main").map(({ threadId }) => threadId)).toEqual(["child"]);
  });

  it("keeps the new turn of a sub-agent when the end of its former one comes late", () => {
    const subagents = new CodexSubagents();
    subagents.receive(ITEM, codexNaming("main", "child", "/root/review"));
    subagents.receive(STARTED, codexTurnOf("child", "second"));
    subagents.receive(COMPLETED, codexTurnOf("child", "first", "completed"));
    expect(subagents.runningUnder("main")).toHaveLength(1);
  });
});
