import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { type AgentEvent, AgentEventKind } from "@jbwittner/shepod-common";

import { modelOf, translate } from "./claude-messages.ts";
import { QUESTION_TOOL } from "./claude-questions.ts";
import { TokenRedactor } from "./token-redactor.ts";

/** Separates a text from the different one that was streamed before it, which cannot be taken back. */
const PARAGRAPH_BREAK = "\n\n";

/**
 * One answer of Claude, read message by message: its text is given once, whether it was streamed,
 * came whole or both, and the token is removed from every event.
 */
export class ClaudeAnswer {
  readonly #redactor: TokenRedactor;
  /** What was streamed and has not come again yet in a whole message. */
  #streamed = "";
  #hasText = false;
  /** The last model that was named; empty before the first one. */
  #model = "";

  /** An answer that holds nothing yet, with the token that must never appear in it. */
  constructor(token: string) {
    this.#redactor = new TokenRedactor(() => [token]);
  }

  /** The events that the next message of the SDK gives. */
  read(message: SDKMessage): AgentEvent[] {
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
      const hasQuestion = message.message.content.some(
        (block) => block.type === "tool_use" && block.name === QUESTION_TOOL,
      );
      // Not for a sub-agent's: the main text may go on after it, in the middle of the token.
      const endsMainText = hasQuestion && message.parent_tool_use_id === null;
      if (endsMainText) {
        // The question gives no event here, yet the whole text must be shown before it.
        events.push(...toTextEvents(this.#redactor.flush()));
      } else {
        // A block has ended: its last letters must not wait for the next one, maybe a long tool call.
        events.push(...toTextEvents(this.#redactor.release()));
      }
    }
    for (const event of translate(message)) {
      if (event.kind === AgentEventKind.textDelta) {
        this.#streamed += event.text;
        events.push(...this.#addText(event.text));
      } else {
        events.push(...this.end(event));
      }
    }
    return events;
  }

  /** This event without the token, after the text that was held back, if any. */
  end(event: AgentEvent): AgentEvent[] {
    const events = toTextEvents(this.#redactor.flush());
    let redacted = event;
    if (event.kind === AgentEventKind.toolStarted) {
      redacted = {
        kind: event.kind,
        toolUseId: this.#redactor.redact(event.toolUseId),
        name: this.#redactor.redact(event.name),
        summary: this.#redactor.redact(event.summary),
      };
    } else if (event.kind === AgentEventKind.toolFinished) {
      redacted = { ...event, toolUseId: this.#redactor.redact(event.toolUseId) };
    } else if (event.kind === AgentEventKind.failed) {
      redacted = { kind: event.kind, message: this.#redactor.redact(event.message) };
    }
    events.push(redacted);
    return events;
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

/** One event for this text, none when it is empty. */
function toTextEvents(text: string): AgentEvent[] {
  const events: AgentEvent[] = [];
  if (text !== "") {
    events.push({ kind: AgentEventKind.textDelta, text });
  }
  return events;
}
