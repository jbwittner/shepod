import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentEvent } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { ClaudeAnswer } from "../../../src/drivers/claude-answer.ts";
import {
  assistantMessage,
  CLAUDE_TOKEN,
  claudeMessage,
  CORE_TOKEN,
  madeUpJwt,
  MESSAGE_START,
  messageStart,
  readRecording,
  type RecordingName,
  resultMessage,
  textDelta,
} from "../../helpers.ts";

/** The events of these messages, read one after the other. */
function readAll(messages: SDKMessage[]): AgentEvent[] {
  const answer = new ClaudeAnswer([CLAUDE_TOKEN, CORE_TOKEN]);
  return messages.flatMap((message) => answer.read(message));
}

/** The text of these messages, as the user reads it. */
function textOf(messages: SDKMessage[]): string {
  let text = "";
  for (const event of readAll(messages)) {
    if (event.kind === "text_delta") {
      text += event.text;
    }
  }
  return text;
}

/** A whole text block of Claude. */
function wholeText(text: string): SDKMessage {
  return assistantMessage([{ type: "text", text }]);
}

/** The message by which Claude Code gives the result of a tool. */
function toolResult(id: string, result: unknown, fields: object = {}): SDKMessage {
  return claudeMessage({
    type: "user",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id }] },
    parent_tool_use_id: null,
    tool_use_result: result,
    ...fields,
  });
}

/** The message by which Claude uses this tool. */
function toolUse(id: string, name: string, input: unknown): SDKMessage {
  return assistantMessage([{ type: "tool_use", id, name, input }]);
}

describe("ClaudeAnswer.read", () => {
  it("gives the whole command and its output, without any token", () => {
    const command = `echo ${CLAUDE_TOKEN}\necho ${CORE_TOKEN}`;
    const stdout = `${CLAUDE_TOKEN}\n${CORE_TOKEN}`;
    const events = readAll([
      toolUse("one", "Bash", { command }),
      toolResult("one", { stdout, stderr: "" }),
    ]);
    expect(events).toEqual([
      {
        kind: "tool_started",
        toolUseId: "one",
        name: "Bash",
        summary: "echo <token> echo <token>",
        details: { command: { start: "echo <token>\necho <token>", omitted: 0, end: "" } },
      },
      {
        kind: "tool_finished",
        toolUseId: "one",
        isError: false,
        details: { output: { start: "<token>\n<token>", omitted: 0, end: "" } },
      },
    ]);
  });

  it("gives no details for another tool, whose result may be a whole file", () => {
    const events = readAll([
      toolUse("one", "Read", { file_path: "/a" }),
      toolResult("one", { stdout: "content", stderr: "" }),
      toolResult("unknown", { stdout: "content", stderr: "" }),
    ]);
    expect(events).toHaveLength(3);
    for (const event of events) {
      expect(event).not.toHaveProperty("details");
    }
  });

  it("gives the details of the recorded command", () => {
    const events = readAll(readRecording("tool"));
    expect(events.find((event) => event.kind === "tool_finished")).toMatchObject({
      details: { output: { start: "hello", omitted: 0, end: "" } },
    });
  });

  it("gives no output for a command that was stopped, but the words of Claude Code nowhere", () => {
    const events = readAll(readRecording("stopped"));
    const finished = events.find((event) => event.kind === "tool_finished");
    expect(finished).toMatchObject({ isError: true, details: {} });
    expect(JSON.stringify(events)).not.toContain("doesn't want to proceed");
  });

  it("shows at once a JWT, which is not the token of Claude", () => {
    const jwt = madeUpJwt({ sub: "an example" });
    expect(readAll([textDelta(`It is ${jwt}`)])).toEqual([
      { kind: "text_delta", text: `It is ${jwt}` },
    ]);
  });

  it.each<RecordingName>(["text", "resumed"])("gives the text of %s exactly once", (name) => {
    const messages = readRecording(name);
    const result = messages.find((message) => message.type === "result");
    expect(result).toMatchObject({ subtype: "success", result: textOf(messages) });
    expect(textOf(messages)).not.toBe("");
  });

  it("does not show the refusal of the token as an answer", () => {
    expect(readAll(readRecording("invalid-token"))).toMatchObject([{ kind: "failed" }]);
  });

  it("gives a text that was never streamed", () => {
    expect(textOf([wholeText("Hello")])).toBe("Hello");
  });

  it("gives the end of a text whose stream was cut", () => {
    expect(textOf([MESSAGE_START, textDelta("Hel"), wholeText("Hello")])).toBe("Hello");
  });

  it("gives whole, apart, an answer that differs from what was streamed", () => {
    const messages = [MESSAGE_START, textDelta("Hel"), wholeText("Good morning")];
    expect(textOf(messages)).toBe("Hel\n\nGood morning");
  });

  it("gives once a text whose surrounding spaces were removed", () => {
    expect(textOf([MESSAGE_START, textDelta("\nHello \n"), wholeText("Hello")])).toBe("\nHello \n");
  });

  it("gives several blocks once, whether they come together or one by one", () => {
    const blocks = [
      { type: "text", text: "One." },
      { type: "text", text: "Two." },
    ];
    const streamed = [MESSAGE_START, textDelta("One."), textDelta("Two.")];
    expect(textOf([...streamed, assistantMessage(blocks)])).toBe("One.Two.");
    expect(textOf([...streamed, wholeText("One."), wholeText("Two.")])).toBe("One.Two.");
  });

  it("compares a text with its own message only, not with one whose stream was given up", () => {
    const messages = [MESSAGE_START, textDelta("Hel"), MESSAGE_START, wholeText("Hello")];
    expect(textOf(messages)).toBe("HelHello");
  });

  it("gives the task and the steps of a sub-agent, as those of the tool that shows it", () => {
    const parent = { parent_tool_use_id: "a1" };
    const step = { parentToolUseId: "a1" };
    const command = { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } };
    const result = { type: "tool_result", tool_use_id: "t1", content: `a ${CORE_TOKEN}` };
    const messages = [
      toolUse("a1", "Agent", { description: "look", prompt: `Look ${CLAUDE_TOKEN}` }),
      assistantMessage([{ type: "text", text: `I see ${CLAUDE_TOKEN}` }], parent),
      assistantMessage([command], parent),
      claudeMessage({ type: "user", message: { content: [result] }, ...parent }),
      toolResult("a1", undefined),
      assistantMessage([{ type: "text", text: "Too late" }], parent),
    ];
    expect(readAll(messages)).toEqual([
      { kind: "tool_started", toolUseId: "a1", name: "Agent", summary: "look" },
      { kind: "subagent_text", ...step, text: "Look <token>", isTask: true },
      { kind: "subagent_text", ...step, text: "I see <token>", isTask: false },
      {
        kind: "tool_started",
        toolUseId: "t1",
        name: "Bash",
        summary: "ls",
        ...step,
        details: { command: { start: "ls", omitted: 0, end: "" } },
      },
      {
        kind: "tool_finished",
        toolUseId: "t1",
        isError: false,
        ...step,
        details: { output: { start: "a <token>", omitted: 0, end: "" } },
      },
      { kind: "tool_finished", toolUseId: "a1", isError: false },
    ]);
  });

  it("gives the sub-agent of a sub-agent as one step, without its task nor its own steps", () => {
    const messages = [
      toolUse("a1", "Agent", { description: "outer", prompt: "" }),
      assistantMessage(
        [{ type: "tool_use", id: "a2", name: "Agent", input: { description: "in", prompt: "x" } }],
        { parent_tool_use_id: "a1" },
      ),
      assistantMessage([{ type: "text", text: "hidden" }], { parent_tool_use_id: "a2" }),
    ];
    expect(readAll(messages)).toEqual([
      { kind: "tool_started", toolUseId: "a1", name: "Agent", summary: "outer" },
      {
        kind: "tool_started",
        toolUseId: "a2",
        name: "Agent",
        summary: "in",
        parentToolUseId: "a1",
      },
    ]);
  });

  it("gives the result's text when nothing else was shown, as for a command such as /usage", () => {
    expect(readAll([resultMessage({ result: "10 % used" })])).toEqual([
      { kind: "text_delta", text: "10 % used" },
      { kind: "completed" },
    ]);
  });

  it("removes the token from a text, even cut over several pieces", () => {
    const messages = [
      MESSAGE_START,
      textDelta(`It is ${CLAUDE_TOKEN.slice(0, 30)}`),
      textDelta(`${CLAUDE_TOKEN.slice(30)}.`),
      wholeText(`It is ${CLAUDE_TOKEN}.`),
    ];
    expect(textOf(messages)).toBe("It is <token>.");
  });

  it("removes the token from a whole text, a tool and a failure", () => {
    const input = { command: `echo ${CLAUDE_TOKEN}` };
    const tool = { type: "tool_use", id: CLAUDE_TOKEN, name: "Bash", input };
    const toolResult = { type: "tool_result", tool_use_id: CLAUDE_TOKEN, is_error: false };
    const messages = [
      wholeText(CLAUDE_TOKEN),
      assistantMessage([tool]),
      claudeMessage({ type: "user", message: { content: [toolResult] } }),
      resultMessage({ is_error: true, result: `bad ${CLAUDE_TOKEN}` }),
    ];
    expect(readAll(messages)).toEqual([
      { kind: "text_delta", text: "<token>" },
      {
        kind: "tool_started",
        toolUseId: "<token>",
        name: "Bash",
        summary: "echo <token>",
        details: { command: { start: "echo <token>", omitted: 0, end: "" } },
      },
      { kind: "tool_finished", toolUseId: "<token>", isError: false, details: {} },
      { kind: "failed", message: "bad <token>" },
    ]);
  });

  it("gives no output to commands whose results come in one message, which holds a single output", () => {
    const use = (id: string): Record<string, unknown> => ({
      type: "tool_use",
      id,
      name: "Bash",
      input: { command: "ls" },
    });
    const result = (id: string): Record<string, unknown> => ({
      type: "tool_result",
      tool_use_id: id,
    });
    const events = readAll([
      assistantMessage([use("one"), use("two")]),
      claudeMessage({
        type: "user",
        message: { content: [result("one"), result("two")] },
        tool_use_result: { stdout: "a.txt", stderr: "" },
      }),
    ]);
    expect(events.filter((event) => event.kind === "tool_finished")).toEqual([
      { kind: "tool_finished", toolUseId: "one", isError: false, details: {} },
      { kind: "tool_finished", toolUseId: "two", isError: false, details: {} },
    ]);
  });

  it("gives the last letters of a text once its whole block arrives, without waiting for a tool", () => {
    const text = "Here are the files";
    expect(readAll([MESSAGE_START, textDelta(text), wholeText(text)])).toEqual([
      { kind: "text_delta", text: "Here are the file" },
      { kind: "text_delta", text: "s" },
    ]);
  });

  it("removes a token cut between the end of a block and the pieces of the next one", () => {
    const start = `It is ${CLAUDE_TOKEN.slice(0, 10)}`;
    const end = CLAUDE_TOKEN.slice(10);
    // One character at a time: no piece is long enough to be recognized by itself.
    const pieces = Array.from(end, (character) => textDelta(character));
    const messages = [MESSAGE_START, textDelta(start), wholeText(start), ...pieces, wholeText(end)];
    expect(textOf(messages)).toBe(`${start}<token>`);
  });

  it("gives what it held back before the next event", () => {
    const tool = { type: "tool_use", id: "tool-1", name: "Bash", input: { command: "ls" } };
    const messages = [MESSAGE_START, textDelta("yes"), assistantMessage([tool])];
    expect(readAll(messages)).toEqual([
      { kind: "text_delta", text: "ye" },
      { kind: "text_delta", text: "s" },
      {
        kind: "tool_started",
        toolUseId: "tool-1",
        name: "Bash",
        summary: "ls",
        details: { command: { start: "ls", omitted: 0, end: "" } },
      },
    ]);
  });

  it.each(["AskUserQuestion", "Bash"])(
    "still removes a token cut around a sub-agent's use of %s",
    (name) => {
      const tool = { type: "tool_use", id: "tool-2", name, input: {} };
      const messages = [
        toolUse("tool-1", "Agent", {}),
        MESSAGE_START,
        textDelta(CLAUDE_TOKEN.slice(0, 10)),
        assistantMessage([tool, { type: "text", text: "Hi" }], { parent_tool_use_id: "tool-1" }),
        ...Array.from(CLAUDE_TOKEN.slice(10), (letter) => textDelta(letter)),
        resultMessage(),
      ];
      const shown = textOf(messages);
      expect(shown).toContain("<token>");
      expect(shown).not.toContain(CLAUDE_TOKEN.slice(10));
    },
  );

  it("gives what it held back, however long, before a question", () => {
    const start = CLAUDE_TOKEN.slice(0, 20);
    const question = { type: "tool_use", id: "tool-1", name: "AskUserQuestion", input: {} };
    const text = `See ${start}`;
    const messages = [
      MESSAGE_START,
      textDelta(text),
      wholeText(text),
      assistantMessage([question]),
    ];
    expect(readAll(messages)).toEqual([
      { kind: "text_delta", text: "See " },
      { kind: "text_delta", text: "<token>" },
    ]);
  });

  it.each<RecordingName>(["text", "resumed", "tool"])(
    "names the model of %s once, first",
    (name) => {
      const events = readAll(readRecording(name));
      const model = { kind: "model_used", model: "claude-sonnet-5-6" };
      expect(events[0]).toEqual(model);
      expect(events.filter((event) => event.kind === "model_used")).toEqual([model]);
    },
  );

  it("names each model when Claude changes it during the answer", () => {
    const messages = [messageStart("one"), messageStart("one"), messageStart("two")];
    expect(readAll(messages)).toEqual([
      { kind: "model_used", model: "one" },
      { kind: "model_used", model: "two" },
    ]);
  });

  it("names the model of an answer that was not streamed", () => {
    const message = { model: "one", content: [{ type: "text", text: "Hello" }] };
    expect(readAll([claudeMessage({ type: "assistant", message })])).toEqual([
      { kind: "model_used", model: "one" },
      { kind: "text_delta", text: "Hello" },
    ]);
  });

  it("names neither a sub-agent's model nor the one Claude Code gives to its own messages", () => {
    const own = { model: "<synthetic>", content: [] };
    const messages = [
      messageStart("small", "tool-1"),
      claudeMessage({ type: "assistant", message: own }),
    ];
    expect(readAll(messages)).toEqual([]);
  });

  it("removes the token from the name of a model", () => {
    expect(readAll([messageStart(CLAUDE_TOKEN)])).toEqual([
      { kind: "model_used", model: "<token>" },
    ]);
  });

  it("still removes a token cut around the start of a message", () => {
    const messages = [
      textDelta(CLAUDE_TOKEN.slice(0, 30)),
      messageStart("one"),
      textDelta(CLAUDE_TOKEN.slice(30)),
    ];
    expect(textOf(messages)).toBe("<token>");
  });
});
