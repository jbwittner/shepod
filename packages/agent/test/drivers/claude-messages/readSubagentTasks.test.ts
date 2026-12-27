import { describe, expect, it } from "vitest";

import { readSubagentTasks } from "../../../src/drivers/claude-messages.ts";
import { assistantMessage, textDelta } from "../../helpers.ts";

describe("readSubagentTasks", () => {
  it("gives the task of each sub-agent, under both names of the tool, and of no other tool", () => {
    const message = assistantMessage([
      { type: "tool_use", id: "a1", name: "Agent", input: { prompt: "Look." } },
      { type: "tool_use", id: "a2", name: "Task", input: { prompt: "Review." } },
      { type: "tool_use", id: "t1", name: "Bash", input: { prompt: "ls" } },
    ]);
    expect([...readSubagentTasks(message)]).toEqual([
      ["a1", "Look."],
      ["a2", "Review."],
    ]);
  });

  it("gives an empty task when the input does not hold it", () => {
    const message = assistantMessage([{ type: "tool_use", id: "a1", name: "Agent", input: {} }]);
    expect([...readSubagentTasks(message)]).toEqual([["a1", ""]]);
  });

  it("gives nothing for a message that uses no tool", () => {
    expect(readSubagentTasks(textDelta("Hi")).size).toBe(0);
  });
});
