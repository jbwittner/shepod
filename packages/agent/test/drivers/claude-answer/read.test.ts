import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentEvent } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { ClaudeAnswer } from "../../../src/drivers/claude-answer.ts";
import {
  assistantMessage,
  CLAUDE_TOKEN,
  claudeMessage,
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
  const answer = new ClaudeAnswer(CLAUDE_TOKEN);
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

describe("ClaudeAnswer.read", () => {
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

  it("gives nothing for a sub-agent's whole text", () => {
    const message = assistantMessage([{ type: "text", text: "x" }], { parent_tool_use_id: "t" });
    expect(readAll([message])).toEqual([]);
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
      { kind: "tool_started", toolUseId: "<token>", name: "Bash", summary: "echo <token>" },
      { kind: "tool_finished", toolUseId: "<token>", isError: false },
      { kind: "failed", message: "bad <token>" },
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
      { kind: "tool_started", toolUseId: "tool-1", name: "Bash", summary: "ls" },
    ]);
  });

  it.each(["AskUserQuestion", "Bash"])(
    "still removes a token cut around a sub-agent's use of %s",
    (name) => {
      const tool = { type: "tool_use", id: "tool-2", name, input: {} };
      const messages = [
        MESSAGE_START,
        textDelta(CLAUDE_TOKEN.slice(0, 10)),
        assistantMessage([tool], { parent_tool_use_id: "tool-1" }),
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
      const model = { kind: "model_used", model: "claude-sonnet-5-5" };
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
