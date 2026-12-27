import { describe, expect, it } from "vitest";

import { translateSubagent } from "../../../src/drivers/claude-messages.ts";
import { assistantMessage, claudeMessage, messageStart } from "../../helpers.ts";

describe("translateSubagent", () => {
  it("gives the texts and the tools of a message, without what the sub-agent thinks", () => {
    const message = assistantMessage([
      { type: "thinking", thinking: "Hmm", signature: "s" },
      { type: "text", text: "\nI look.\n" },
      { type: "text", text: "\n" },
      { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } },
      { type: "tool_use", id: "t2", name: "AskUserQuestion", input: {} },
    ]);
    expect(translateSubagent(message, "p1")).toEqual([
      { kind: "subagent_text", parentToolUseId: "p1", text: "I look.", isTask: false },
      {
        kind: "tool_started",
        toolUseId: "t1",
        name: "Bash",
        summary: "ls",
        parentToolUseId: "p1",
      },
    ]);
  });

  it("gives the end of a tool, but not the task, which comes as a message of the user", () => {
    const result = { type: "tool_result", tool_use_id: "t1", is_error: true, content: "No." };
    const task = { type: "text", text: "Review it." };
    const message = claudeMessage({ type: "user", message: { content: [task, result] } });
    expect(translateSubagent(message, "p1")).toEqual([
      { kind: "tool_finished", toolUseId: "t1", isError: true, parentToolUseId: "p1" },
    ]);
  });

  it("gives nothing for any other message", () => {
    expect(translateSubagent(messageStart("claude-sonnet-5-6"), "p1")).toEqual([]);
  });
});
