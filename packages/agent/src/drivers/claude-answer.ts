import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { type AgentEvent, AgentEventKind } from "@jbwittner/shepod-common";

import { countToolResults, readCommandEnd, readCommands, readToolText } from "./claude-commands.ts";
import { modelOf, readSubagentTasks, translate, translateSubagent } from "./claude-messages.ts";
import { QUESTION_TOOL } from "./claude-questions.ts";
import { endDetails, type RawCommandEnd, startDetails } from "./command-details.ts";
import { TokenRedactor } from "./token-redactor.ts";

/** Separates a text from the different one that was streamed before it, which cannot be taken back. */
const PARAGRAPH_BREAK = "\n\n";

/**
 * One answer of Claude, read message by message: its text is given once, whether it was streamed,
 * came whole or both, and the tokens are removed from every event.
 */
export class ClaudeAnswer {
  readonly #redactor: TokenRedactor;
  /** What was streamed and has not come again yet in a whole message. */
  #streamed = "";
  #hasText = false;
  /** The last model that was named; empty before the first one. */
  #model = "";
  /** The ids of the commands that run: the result of a tool does not say which tool gave it. */
  readonly #commands = new Set<string>();

  /** The tools that show the sub-agents at work: the steps of any other are left out. */
  readonly #subagents = new Set<string>();

  /** An answer that holds nothing yet, with the tokens that must never appear in it. */
  constructor(hiddenTokens: readonly string[]) {
    this.#redactor = new TokenRedactor(() => hiddenTokens);
  }

  /** The events that the next message of the SDK gives. */
  read(message: SDKMessage): AgentEvent[] {
    let events: AgentEvent[];
    const parentToolUseId = subagentOf(message);
    if (parentToolUseId === undefined) {
      events = this.#readOwn(message);
    } else {
      events = this.#readSubagent(message, parentToolUseId);
    }
    return events;
  }

  /** The steps that a message of this sub-agent gives, without touching the text of the answer. */
  #readSubagent(message: SDKMessage, parentToolUseId: string): AgentEvent[] {
    let events: AgentEvent[] = [];
    // Not for the sub-agent of a sub-agent, which is only one step, nor for one that has ended.
    if (this.#subagents.has(parentToolUseId)) {
      events = translateSubagent(message, parentToolUseId).map((event) =>
        this.#redactEvent(this.#addDetails(event, message)),
      );
    }
    return events;
  }

  /** The events of a message that comes from no sub-agent. */
  #readOwn(message: SDKMessage): AgentEvent[] {
    const events: AgentEvent[] = [];
    const model = modelOf(message);
    const isNewModel = model !== "" && model !== this.#model;
    if (isNewModel) {
      this.#model = model;
      // Not through end(), which would forget the letters held back: the token may go on after it.
      events.push({ kind: AgentEventKind.modelUsed, model: this.#redactor.redact(model) });
    }
    const missingText = this.#findMissingText(message);
    if (missingText !== "") {
      events.push(...this.#addText(missingText));
    }
    if (message.type === "assistant") {
      const endsMainText = message.message.content.some(
        (block) => block.type === "tool_use" && block.name === QUESTION_TOOL,
      );
      if (endsMainText) {
        // The question gives no event here, yet the whole text must be shown before it.
        events.push(...toTextEvents(this.#redactor.flush()));
      } else {
        // A block has ended: its last letters must not wait for the next one, maybe a long tool call.
        events.push(...toTextEvents(this.#redactor.release()));
      }
    }
    const tasks = readSubagentTasks(message);
    for (const event of translate(message)) {
      if (event.kind === AgentEventKind.textDelta) {
        this.#streamed += event.text;
        events.push(...this.#addText(event.text));
      } else {
        events.push(...this.end(this.#addDetails(event, message)));
      }
      if (event.kind === AgentEventKind.toolStarted) {
        events.push(...this.#startSubagent(event.toolUseId, tasks.get(event.toolUseId)));
      } else if (event.kind === AgentEventKind.toolFinished) {
        this.#subagents.delete(event.toolUseId);
      }
    }
    return events;
  }

  /** This event without the tokens, already removed from its details, after the text held back, if any. */
  end(event: AgentEvent): AgentEvent[] {
    return [...toTextEvents(this.#redactor.flush()), this.#redactEvent(event)];
  }

  /** Follows the sub-agent that this tool shows, and gives its task if there is one; nothing for another tool. */
  #startSubagent(parentToolUseId: string, task: string | undefined): AgentEvent[] {
    const events: AgentEvent[] = [];
    if (task !== undefined) {
      this.#subagents.add(parentToolUseId);
      if (task.trim() !== "") {
        const { subagentText: kind } = AgentEventKind;
        events.push(this.#redactEvent({ kind, parentToolUseId, text: task.trim(), isTask: true }));
      }
    }
    return events;
  }

  /** This event without the tokens, already removed from its details. */
  #redactEvent(event: AgentEvent): AgentEvent {
    let redacted = event;
    if (event.kind === AgentEventKind.toolStarted) {
      redacted = {
        ...event,
        toolUseId: this.#redactor.redact(event.toolUseId),
        name: this.#redactor.redact(event.name),
        summary: this.#redactor.redact(event.summary),
      };
    } else if (event.kind === AgentEventKind.subagentText) {
      redacted = { ...event, text: this.#redactor.redact(event.text) };
    } else if (event.kind === AgentEventKind.toolFinished) {
      redacted = { ...event, toolUseId: this.#redactor.redact(event.toolUseId) };
    } else if (event.kind === AgentEventKind.failed) {
      redacted = { kind: event.kind, message: this.#redactor.redact(event.message) };
    }
    return redacted;
  }

  /** This event with the details of its command, without any token; the same event for another tool. */
  #addDetails(event: AgentEvent, message: SDKMessage): AgentEvent {
    let detailed = event;
    if (event.kind === AgentEventKind.toolStarted) {
      const command = readCommands(message).get(event.toolUseId);
      if (command !== undefined) {
        this.#commands.add(event.toolUseId);
        detailed = { ...event, details: startDetails(command, this.#redactor) };
      }
    } else if (event.kind === AgentEventKind.toolFinished && message.type === "user") {
      const isCommand = this.#commands.delete(event.toolUseId);
      if (isCommand) {
        let end: RawCommandEnd = {};
        // The message holds one output only: with several results, nothing says whose it is.
        if (countToolResults(message) === 1) {
          end = readCommandEnd(message.tool_use_result);
        }
        const isStepWithoutResult =
          event.parentToolUseId !== undefined && message.tool_use_result === undefined;
        if (isStepWithoutResult) {
          end = readToolText(message, event.toolUseId);
        }
        detailed = { ...event, details: endDetails(end, this.#redactor) };
      }
    }
    return detailed;
  }

  /** Adds this text to the answer and gives what can be shown now. */
  #addText(text: string): AgentEvent[] {
    this.#hasText = this.#hasText || text !== "";
    return toTextEvents(this.#redactor.push(text));
  }

  /** The text of a whole message or of a result that was never streamed; empty when there is none. */
  #findMissingText(message: SDKMessage): string {
    let missingText = "";
    if (message.type === "stream_event") {
      const isNewMessage =
        message.parent_tool_use_id === null && message.event.type === "message_start";
      if (isNewMessage) {
        this.#streamed = "";
      }
    } else if (message.type === "assistant") {
      // An error's text comes again in the result, which gives the failure.
      const isAnswer = message.parent_tool_use_id === null && message.error === undefined;
      if (isAnswer) {
        for (const block of message.message.content) {
          if (block.type === "text") {
            missingText += this.#compare(block.text);
          }
        }
      }
    } else if (message.type === "result" && message.subtype === "success") {
      // The answer to a command such as /usage may come in the result alone.
      const isOnlyInResult = !message.is_error && !this.#hasText;
      if (isOnlyInResult) {
        missingText = message.result;
      }
    }
    return missingText;
  }

  /** What this whole block adds to the streamed text, which it uses up; its outer spaces may differ. */
  #compare(block: string): string {
    const streamed = this.#streamed.trimStart();
    const text = block.trim();
    let missingText: string;
    if (streamed === "") {
      missingText = block;
      this.#streamed = "";
    } else if (streamed.startsWith(text)) {
      missingText = "";
      this.#streamed = streamed.slice(text.length);
    } else if (block.trimStart().startsWith(streamed)) {
      missingText = block.trimStart().slice(streamed.length);
      this.#streamed = "";
    } else {
      missingText = `${PARAGRAPH_BREAK}${block}`;
      this.#streamed = "";
    }
    return missingText;
  }
}

/** The tool that shows the sub-agent from which this message comes; undefined for one of the answer itself. */
function subagentOf(message: SDKMessage): string | undefined {
  let parentToolUseId: string | undefined;
  if ("parent_tool_use_id" in message) {
    parentToolUseId = message.parent_tool_use_id ?? undefined;
  }
  return parentToolUseId;
}

/** One event for this text, none when it is empty. */
function toTextEvents(text: string): AgentEvent[] {
  const events: AgentEvent[] = [];
  if (text !== "") {
    events.push({ kind: AgentEventKind.textDelta, text });
  }
  return events;
}
