import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentEvent } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { translate } from "../../../src/drivers/claude-messages.ts";
import {
  assistantMessage,
  claudeMessage,
  readRecording,
  type RecordingName,
  resultMessage,
  textDelta,
} from "../../helpers.ts";

/** The events of a whole recording. */
function translateRecording(name: RecordingName): AgentEvent[] {
  return readRecording(name).flatMap((message) => translate(message));
}

/** The text of these events, joined. */
function textOf(events: AgentEvent[]): string {
  let text = "";
  for (const event of events) {
    if (event.kind === "text_delta") {
      text += event.text;
    }
  }
  return text;
}

/** What Claude answered in a recording, as its result repeats it. */
function recordedAnswer(name: RecordingName): string {
  let answer = "";
  for (const message of readRecording(name)) {
    if (message.type === "result" && message.subtype === "success") {
      answer = message.result;
    }
  }
  return answer;
}

/** The use of a tool with this input. */
function toolUse(name: string, input: unknown): SDKMessage {
  return assistantMessage([{ type: "tool_use", id: "tool-1", name, input }]);
}

describe("translate", () => {
  it.each<RecordingName>(["text", "resumed"])(
    "gives the text of the recording %s once, in pieces, then its end",
    (name) => {
      const events = translateRecording(name);
      expect(recordedAnswer(name)).not.toBe("");
      expect(textOf(events)).toBe(recordedAnswer(name));
      expect(events.slice(0, -1).every((event) => event.kind === "text_delta")).toBe(true);
      expect(events.length).toBeGreaterThan(2);
      expect(events.at(-1)).toEqual({ kind: "completed" });
    },
  );

  it("gives a tool's start with its command, then its end", () => {
    const toolUseId = "toolu_018A567Jc8xKKHLfnnSQg4rL";
    expect(translateRecording("tool")).toEqual([
      { kind: "tool_started", toolUseId, name: "Bash", summary: "echo hello" },
      { kind: "tool_finished", toolUseId, isError: false },
      { kind: "text_delta", text: "Done" },
      { kind: "text_delta", text: "." },
      { kind: "text_delta", text: " The command printed `hello`" },
      { kind: "text_delta", text: "." },
      { kind: "completed" },
    ]);
  });

  it("ends an interrupted turn as stopped, without the text written for Claude", () => {
    const toolUseId = "toolu_012Cp6q3XWHvJa6uMELRvqQD";
    expect(translateRecording("stopped")).toEqual([
      { kind: "tool_started", toolUseId, name: "Bash", summary: "sleep 30" },
      { kind: "tool_finished", toolUseId, isError: true },
      { kind: "stopped" },
    ]);
  });

  it("fails naming the variable when the token is refused", () => {
    expect(translateRecording("invalid-token")).toEqual([
      {
        kind: "failed",
        message:
          "Claude refused the token of SHEPOD_CLAUDE_OAUTH_TOKEN: create one with `claude setup-token`, give it to the agent, then start it again. With Docker Compose, use `docker compose up -d`: a restart keeps the old token.",
      },
    ]);
  });

  it("fails with the SDK's words when a successful result is an error", () => {
    const message = resultMessage({ is_error: true, result: "API Error: 529 Overloaded" });
    expect(translate(message)).toEqual([{ kind: "failed", message: "API Error: 529 Overloaded" }]);
  });

  it("says that the usage limit is reached, with the SDK's words, which say until when", () => {
    const message = resultMessage({
      is_error: true,
      api_error_status: 429,
      result: "You've hit your limit · resets 3pm (UTC)",
    });
    expect(translate(message)).toEqual([
      {
        kind: "failed",
        message: "Claude's usage limit is reached: You've hit your limit · resets 3pm (UTC)",
      },
    ]);
  });

  it("fails with every error of an error result", () => {
    const message = resultMessage({
      subtype: "error_during_execution",
      is_error: true,
      errors: ["first", "second"],
    });
    expect(translate(message)).toEqual([{ kind: "failed", message: "first\nsecond" }]);
  });

  it("names the kind of an error result without any word", () => {
    const message = resultMessage({
      subtype: "error_during_execution",
      is_error: true,
      errors: [],
    });
    expect(translate(message)).toEqual([
      { kind: "failed", message: "Claude ended the turn with an error (error_during_execution)." },
    ]);
  });

  it("says that the limit of the profile is reached, and that the conversation can go on", () => {
    const message = resultMessage({
      subtype: "error_max_turns",
      is_error: true,
      errors: ["Reached maximum number of turns (1)"],
      terminal_reason: "max_turns",
    });
    expect(translate(message)).toEqual([
      {
        kind: "failed",
        message:
          "The agent reached the limit of steps of its profile (maxTurns). Send a message to go on.",
      },
    ]);
  });

  it("says that Claude Code could not start when the result says so", () => {
    const message = resultMessage({
      subtype: "error_during_execution",
      is_error: true,
      errors: ["cannot run as root"],
      startup_failure_reason: "bypass_root",
    });
    expect(translate(message)).toEqual([
      { kind: "failed", message: "Claude Code could not start: cannot run as root" },
    ]);
  });

  it("gives nothing for a sub-agent's messages", () => {
    const fromSubagent = { parent_tool_use_id: "tool-0" };
    const toolResult = { type: "tool_result", tool_use_id: "tool-1", content: "x" };
    const messages = [
      { ...textDelta("hidden"), ...fromSubagent } as SDKMessage,
      assistantMessage([{ type: "tool_use", id: "tool-1", name: "Bash", input: {} }], fromSubagent),
      claudeMessage({ type: "user", message: { content: [toolResult] }, ...fromSubagent }),
    ];
    expect(messages.flatMap((message) => translate(message))).toEqual([]);
  });

  it.each([
    ["Bash", { command: "ls", description: "List" }, "ls"],
    ["Read", { file_path: "/a/b.ts" }, "/a/b.ts"],
    ["Edit", { file_path: "/a/b.ts", old_string: "x", new_string: "y" }, "/a/b.ts"],
    ["Write", { file_path: "/a/b.ts", content: "x" }, "/a/b.ts"],
    ["NotebookEdit", { notebook_path: "/a/b.ipynb", new_source: "x" }, "/a/b.ipynb"],
    ["Glob", { pattern: "**/*.ts", path: "/a" }, "**/*.ts"],
    ["Grep", { pattern: "TODO", path: "/a" }, "TODO"],
    ["WebFetch", { url: "https://example.com", prompt: "x" }, "https://example.com"],
    ["WebSearch", { query: "weather" }, "weather"],
    ["ToolSearch", { query: "select:Read" }, "select:Read"],
    ["Skill", { skill: "review", args: "x" }, "review"],
    ["Monitor", { description: "Wait for the build", timeout_ms: 1 }, "Wait for the build"],
    ["Task", { description: "Find bugs", prompt: "x" }, "Find bugs"],
    ["Agent", { description: "Find bugs", prompt: "x" }, "Find bugs"],
  ])("summarizes %s by its telling field", (name, input, summary) => {
    expect(translate(toolUse(name, input))).toMatchObject([{ kind: "tool_started", summary }]);
  });

  it("does not show the tool that asks the user, which the question replaces", () => {
    const message = assistantMessage([
      { type: "tool_use", id: "tool-1", name: "AskUserQuestion", input: { questions: [] } },
      { type: "tool_use", id: "tool-2", name: "Bash", input: { command: "ls" } },
    ]);
    expect(translate(message)).toEqual([
      { kind: "tool_started", toolUseId: "tool-2", name: "Bash", summary: "ls" },
    ]);
  });

  it("writes a summary on one line, without control characters", () => {
    const input = { command: "  echo a \\\n\t&& echo \u001b[31mb\n" };
    expect(translate(toolUse("Bash", input))).toMatchObject([
      { summary: "echo a \\ && echo [31mb" },
    ]);
  });

  it.each([
    ["an unknown tool", "mcp__other__tool", { command: "secret" }],
    ["a tool named like a method", "toString", { command: "secret" }],
    ["a field that is not a text", "Bash", { command: { a: 1 } }],
    ["a missing input", "Bash", undefined],
    ["an empty input", "Bash", null],
  ])("leaves the summary empty for %s", (_, name, input) => {
    expect(translate(toolUse(name, input))).toEqual([
      { kind: "tool_started", toolUseId: "tool-1", name, summary: "" },
    ]);
  });

  it("ignores a user message that is a plain text", () => {
    expect(translate(claudeMessage({ type: "user", message: { content: "hi" } }))).toEqual([]);
  });
});
