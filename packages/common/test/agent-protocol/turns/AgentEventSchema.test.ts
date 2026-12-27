import { describe, expect, it } from "vitest";

import {
  type AgentEvent,
  AgentEventSchema,
  EVENT_TEXT_MAX_LENGTH,
  FAILURE_MESSAGE_MAX_LENGTH,
  KEPT_PART_MAX_LENGTH,
  MODEL_NAME_MAX_LENGTH,
  type Question,
  QUESTION_TIMEOUT_MAX_SECONDS,
  QUESTIONS_MAX,
  TOOL_NAME_MAX_LENGTH,
  TOOL_SUMMARY_MAX_LENGTH,
  TOOL_USE_ID_MAX_LENGTH,
} from "../../../src/index.ts";

const QUESTION_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const QUESTION: Question = {
  question: "Which color?",
  header: "Color",
  isMultiple: false,
  options: [{ label: "Red", description: "A warm color." }],
};

const events: AgentEvent[] = [
  { kind: "text_delta", text: "Hello" },
  { kind: "tool_started", toolUseId: "toolu_1", name: "Bash", summary: "echo hello" },
  { kind: "tool_finished", toolUseId: "toolu_1", isError: false },
  {
    kind: "tool_started",
    toolUseId: "toolu_1",
    name: "Bash",
    summary: "echo hello",
    details: { command: { start: "echo hello", omitted: 0, end: "" } },
  },
  { kind: "tool_finished", toolUseId: "toolu_1", isError: false, details: {} },
  {
    kind: "tool_finished",
    toolUseId: "toolu_1",
    isError: true,
    details: {
      output: { start: "a", omitted: 5, end: "b" },
      error: { start: "c", omitted: 0, end: "" },
      exitCode: 3,
      isOutputCut: true,
    },
  },
  {
    kind: "tool_started",
    toolUseId: "toolu_2",
    name: "Bash",
    summary: "ls",
    parentToolUseId: "toolu_1",
  },
  { kind: "tool_finished", toolUseId: "toolu_2", isError: false, parentToolUseId: "toolu_1" },
  { kind: "tool_finished", toolUseId: "toolu_1", isError: false, omittedSteps: 12 },
  { kind: "subagent_text", parentToolUseId: "toolu_1", text: "Review it.", isTask: true },
  { kind: "context_lost" },
  { kind: "model_used", model: "claude-sonnet-5-5" },
  { kind: "completed" },
  { kind: "stopped" },
  { kind: "failed", message: "The token was refused." },
  { kind: "question_asked", questionId: QUESTION_ID, questions: [QUESTION] },
  { kind: "question_asked", questionId: QUESTION_ID, questions: [QUESTION], timeoutSeconds: 300 },
  { kind: "question_closed", questionId: QUESTION_ID, outcome: "timed_out" },
  {
    kind: "question_closed",
    questionId: QUESTION_ID,
    outcome: "answered",
    reply: { kind: "choices", choices: [[0]] },
  },
];

/** Tells whether the schema accepts this value. */
function isAccepted(value: unknown): boolean {
  return AgentEventSchema.safeParse(value).success;
}

describe("AgentEventSchema", () => {
  it.each(events)("accepts a valid $kind event", (event) => {
    expect(AgentEventSchema.parse(event)).toEqual(event);
  });

  it.each(events)("rejects an unknown field on a $kind event", (event) => {
    expect(isAccepted({ ...event, extra: true })).toBe(false);
  });

  it("bounds each part of a command's details", () => {
    const longest = "x".repeat(KEPT_PART_MAX_LENGTH);
    const start = { kind: "tool_started", toolUseId: "t", name: "Bash", summary: "" };
    const finish = { kind: "tool_finished", toolUseId: "t", isError: false };
    const kept = { start: longest, omitted: 1, end: longest };
    expect(isAccepted({ ...start, details: { command: kept } })).toBe(true);
    expect(isAccepted({ ...finish, details: { output: kept, error: kept } })).toBe(true);
    for (const wrong of [
      { ...kept, start: `${longest}x` },
      { ...kept, end: `${longest}x` },
      { ...kept, omitted: -1 },
    ]) {
      expect(isAccepted({ ...start, details: { command: wrong } })).toBe(false);
      expect(isAccepted({ ...finish, details: { output: wrong } })).toBe(false);
      expect(isAccepted({ ...finish, details: { error: wrong } })).toBe(false);
    }
  });

  it("bounds the number of questions and the time to answer them", () => {
    const asked = { kind: "question_asked", questionId: QUESTION_ID, questions: [QUESTION] };
    const tooMany = Array(QUESTIONS_MAX + 1).fill(QUESTION);

    expect(QUESTION_TIMEOUT_MAX_SECONDS).toBe(86_400);
    expect(isAccepted({ ...asked, questions: Array(QUESTIONS_MAX).fill(QUESTION) })).toBe(true);
    expect(isAccepted({ ...asked, questions: tooMany })).toBe(false);
    expect(isAccepted({ ...asked, questions: [] })).toBe(false);
    expect(isAccepted({ ...asked, timeoutSeconds: QUESTION_TIMEOUT_MAX_SECONDS })).toBe(true);
    expect(isAccepted({ ...asked, timeoutSeconds: QUESTION_TIMEOUT_MAX_SECONDS + 1 })).toBe(false);
    expect(isAccepted({ ...asked, timeoutSeconds: 0 })).toBe(false);
    expect(isAccepted({ ...asked, timeoutSeconds: 60.5 })).toBe(false);
  });

  it("rejects a closed question with an unknown outcome or a malformed identifier", () => {
    const closed = { kind: "question_closed", questionId: QUESTION_ID, outcome: "cancelled" };

    expect(isAccepted(closed)).toBe(true);
    expect(isAccepted({ ...closed, outcome: "ignored" })).toBe(false);
    expect(isAccepted({ ...closed, questionId: "1" })).toBe(false);
  });

  it("rejects an unknown kind", () => {
    expect(isAccepted({ kind: "thinking" })).toBe(false);
  });

  it("keeps a delta made of spaces or line breaks as it is", () => {
    const delta: AgentEvent = { kind: "text_delta", text: " \n\n" };

    expect(AgentEventSchema.parse(delta)).toEqual(delta);
  });

  it("accepts a tool without a summary", () => {
    expect(isAccepted({ kind: "tool_started", toolUseId: "1", name: "Bash", summary: "" })).toBe(
      true,
    );
  });

  it("bounds the name of a model, which cannot be empty", () => {
    const longest = "a".repeat(MODEL_NAME_MAX_LENGTH);

    expect(MODEL_NAME_MAX_LENGTH).toBe(128);
    expect(isAccepted({ kind: "model_used", model: longest })).toBe(true);
    expect(isAccepted({ kind: "model_used", model: `${longest}a` })).toBe(false);
    expect(isAccepted({ kind: "model_used", model: "" })).toBe(false);
  });

  it("bounds the text of a delta", () => {
    const longest = "a".repeat(EVENT_TEXT_MAX_LENGTH);

    expect(EVENT_TEXT_MAX_LENGTH).toBe(16_000);
    expect(isAccepted({ kind: "text_delta", text: longest })).toBe(true);
    expect(isAccepted({ kind: "text_delta", text: `${longest}a` })).toBe(false);
  });

  it("bounds the identifier, the name and the summary of a tool", () => {
    const started = {
      kind: "tool_started",
      toolUseId: "a".repeat(TOOL_USE_ID_MAX_LENGTH),
      name: "a".repeat(TOOL_NAME_MAX_LENGTH),
      summary: "a".repeat(TOOL_SUMMARY_MAX_LENGTH),
    };

    expect(TOOL_NAME_MAX_LENGTH).toBe(128);
    expect(TOOL_SUMMARY_MAX_LENGTH).toBe(200);
    expect(isAccepted(started)).toBe(true);
    expect(isAccepted({ ...started, toolUseId: `${started.toolUseId}a` })).toBe(false);
    expect(isAccepted({ ...started, name: `${started.name}a` })).toBe(false);
    expect(isAccepted({ ...started, summary: `${started.summary}a` })).toBe(false);
  });

  it("bounds the message of a failure", () => {
    const longest = "a".repeat(FAILURE_MESSAGE_MAX_LENGTH);

    expect(FAILURE_MESSAGE_MAX_LENGTH).toBe(2000);
    expect(isAccepted({ kind: "failed", message: longest })).toBe(true);
    expect(isAccepted({ kind: "failed", message: `${longest}a` })).toBe(false);
  });
});
