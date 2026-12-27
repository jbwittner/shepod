import type {
  SDKAssistantMessage,
  SDKMessage,
  SDKResultMessage,
  SDKUserMessage,
  SDKUserMessageReplay,
} from "@anthropic-ai/claude-agent-sdk";
import { type AgentEvent, AgentEventKind, CommandTool, HttpStatus } from "@jbwittner/shepod-common";
import { z } from "zod";

import { AgentSecretEnv } from "../config/secrets.ts";
import { QUESTION_TOOL } from "./claude-questions.ts";
import { oneLine } from "./one-line.ts";
import { STEPS_LIMIT_MESSAGE } from "./steps-limit-message.ts";

/** Starts the failure of a turn that Claude Code could not even begin. */
export const START_FAILURE_PREFIX = "Claude Code could not start: ";

/**
 * What the user reads when the API refuses the token, whose own words name no variable. A container
 * that restarts keeps its former variables: only a new one reads the new token.
 */
const REFUSED_TOKEN_MESSAGE = `Claude refused the token of ${AgentSecretEnv.claudeToken}: create one with \`claude setup-token\`, give it to the agent, then start it again. With Docker Compose, use \`docker compose up -d\`: a restart keeps the old token.`;

/** The status of the API's answer once a usage limit is reached. */
const TOO_MANY_REQUESTS = 429;

/** Why a turn ended, for one that was interrupted: during the answer, or during a tool. */
const INTERRUPTED_REASONS: readonly (string | undefined)[] = ["aborted_streaming", "aborted_tools"];

/** The tool that starts a sub-agent, whose name changed between versions of Claude Code. */
const SubagentTool = { current: "Agent", former: "Task" } as const;

/** Its names. */
const SUBAGENT_TOOLS: readonly string[] = Object.values(SubagentTool);

/** What is read in its input. */
const SubagentInputSchema = z.object({ prompt: z.string() });

/** The events of the start and of the end of a tool. */
type ToolStarted = Extract<AgentEvent, { kind: typeof AgentEventKind.toolStarted }>;
type ToolFinished = Extract<AgentEvent, { kind: typeof AgentEventKind.toolFinished }>;

/** The field that tells best what each usual tool was asked to do; other tools have no summary. */
const TELLING_FIELDS: ReadonlyMap<string, string> = new Map([
  [CommandTool.claude, "command"],
  ["Read", "file_path"],
  ["Edit", "file_path"],
  ["Write", "file_path"],
  ["NotebookEdit", "notebook_path"],
  ["Glob", "pattern"],
  ["Grep", "pattern"],
  ["WebFetch", "url"],
  ["WebSearch", "query"],
  ["ToolSearch", "query"],
  ["Skill", "skill"],
  [SubagentTool.current, "description"],
  [SubagentTool.former, "description"],
  ["Monitor", "description"],
]);

/** The model Claude Code names in the messages it writes itself, such as an error. */
const NO_MODEL = "<synthetic>";

/**
 * The events that a message of the Claude SDK gives, none for a sub-agent's. The text comes from
 * the streamed pieces only: the whole message, which repeats it, gives just the tools it uses.
 */
export function translate(message: SDKMessage): AgentEvent[] {
  let events: AgentEvent[] = [];
  const isFromSubagent = "parent_tool_use_id" in message && message.parent_tool_use_id !== null;
  if (isFromSubagent) {
    events = [];
  } else if (message.type === "stream_event") {
    const { event } = message;
    if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
      events = [{ kind: AgentEventKind.textDelta, text: event.delta.text }];
    }
  } else if (message.type === "assistant") {
    events = translateToolUses(message);
  } else if (message.type === "user") {
    events = translateToolResults(message);
  } else if (message.type === "result") {
    events = [translateResult(message)];
  }
  return events;
}

/**
 * The steps that a message of a sub-agent gives, for the tool that shows it: its texts, which come
 * whole, and its tools. Neither what it thinks nor its task, which the tool's input holds.
 */
export function translateSubagent(message: SDKMessage, parentToolUseId: string): AgentEvent[] {
  const events: AgentEvent[] = [];
  if (message.type === "assistant") {
    for (const block of message.message.content) {
      if (block.type === "text" && block.text.trim() !== "") {
        const text = block.text.trim();
        events.push({ kind: AgentEventKind.subagentText, parentToolUseId, text, isTask: false });
      }
    }
    for (const started of translateToolUses(message)) {
      events.push({ ...started, parentToolUseId });
    }
  } else if (message.type === "user") {
    for (const finished of translateToolResults(message)) {
      events.push({ ...finished, parentToolUseId });
    }
  }
  return events;
}

/** The task that each sub-agent started by this message is given, by the id of the tool that shows it. */
export function readSubagentTasks(message: SDKMessage): Map<string, string> {
  const tasks = new Map<string, string>();
  if (message.type === "assistant") {
    for (const block of message.message.content) {
      if (block.type === "tool_use" && SUBAGENT_TOOLS.includes(block.name)) {
        const input = SubagentInputSchema.safeParse(block.input).data;
        tasks.set(block.id, input?.prompt ?? "");
      }
    }
  }
  return tasks;
}

/** The exact name of the model that writes this message; empty for a sub-agent's or when none does. */
export function modelOf(message: SDKMessage): string {
  let model = "";
  const isAnswer = "parent_tool_use_id" in message && message.parent_tool_use_id === null;
  if (isAnswer && message.type === "stream_event") {
    if (message.event.type === "message_start") {
      model = message.event.message.model;
    }
  } else if (isAnswer && message.type === "assistant") {
    model = message.message.model;
  }
  if (model === NO_MODEL) {
    model = "";
  }
  return model;
}

/** The start of each tool that this message uses, but the one that asks: its question is shown instead. */
function translateToolUses(message: SDKAssistantMessage): ToolStarted[] {
  const events: ToolStarted[] = [];
  for (const block of message.message.content) {
    if (block.type === "tool_use" && block.name !== QUESTION_TOOL) {
      const summary = summarizeTool(block.name, block.input);
      const { id: toolUseId, name } = block;
      events.push({ kind: AgentEventKind.toolStarted, toolUseId, name, summary });
    }
  }
  return events;
}

/** The end of each tool whose result this message holds. */
function translateToolResults(message: SDKUserMessage | SDKUserMessageReplay): ToolFinished[] {
  const events: ToolFinished[] = [];
  const { content } = message.message;
  // A list of blocks holds the tools' results; what a person wrote may be a plain text.
  if (Array.isArray(content)) {
    for (const block of content) {
      if (block.type === "tool_result") {
        // Without its content: an interrupted tool's is a long text written for Claude. ClaudeAnswer
        // adds what a command printed.
        const isError = block.is_error === true;
        events.push({ kind: AgentEventKind.toolFinished, toolUseId: block.tool_use_id, isError });
      }
    }
  }
  return events;
}

/** What a tool was asked to do, on one line; empty for a tool or an input that is not known. */
function summarizeTool(name: string, input: unknown): string {
  let summary = "";
  const field = TELLING_FIELDS.get(name);
  const canBeRead = field !== undefined && typeof input === "object" && input !== null;
  if (canBeRead) {
    const value = (input as Record<string, unknown>)[field];
    if (typeof value === "string") {
      summary = oneLine(value);
    }
  }
  return summary;
}

/** The final event of a turn: a result can be an error although its subtype is "success". */
function translateResult(result: SDKResultMessage): AgentEvent {
  let event: AgentEvent;
  if (INTERRUPTED_REASONS.includes(result.terminal_reason)) {
    event = { kind: AgentEventKind.stopped };
  } else if (result.subtype === "success" && !result.is_error) {
    event = { kind: AgentEventKind.completed };
  } else {
    event = { kind: AgentEventKind.failed, message: describeFailure(result) };
  }
  return event;
}

/** Why a turn failed, in words useful to the agent's owner; the SDK's own when there is no better. */
function describeFailure(result: SDKResultMessage): string {
  let words: string;
  let status: number | null | undefined;
  let hasStarted = true;
  if (result.subtype === "success") {
    words = result.result;
    status = result.api_error_status;
  } else {
    words = result.errors.join("\n");
    hasStarted = result.startup_failure_reason === undefined;
  }
  if (words.trim() === "") {
    words = `Claude ended the turn with an error (${result.subtype}).`;
  }

  let description = words;
  if (result.subtype === "error_max_turns") {
    description = STEPS_LIMIT_MESSAGE;
  } else if (status === HttpStatus.unauthorized) {
    description = REFUSED_TOKEN_MESSAGE;
  } else if (status === TOO_MANY_REQUESTS) {
    description = `Claude's usage limit is reached: ${words}`;
  } else if (!hasStarted) {
    description = `${START_FAILURE_PREFIX}${words}`;
  }
  return description;
}
