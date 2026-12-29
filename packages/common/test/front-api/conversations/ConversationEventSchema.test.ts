import { describe, expect, it } from "vitest";

import {
  type Attachment,
  type ConversationEvent,
  ConversationEventSchema,
  EVENT_TEXT_MAX_LENGTH,
  FAILURE_MESSAGE_MAX_LENGTH,
  MESSAGE_TEXT_MAX_LENGTH,
  TOOL_SUMMARY_MAX_LENGTH,
} from "../../../src/index.ts";

const base = {
  number: 1,
  at: "2026-12-21T10:00:00.000Z",
  turnId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11",
};

const QUESTION_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const QUESTION = { question: "Which color?", header: "Color", isMultiple: false, options: [] };

const ATTACHMENT: Attachment = {
  id: "5d1f0c52-0d5b-4f0e-9a53-1a2c3b4d5e6f",
  name: "server.log",
  mediaType: "application/octet-stream",
  size: 12,
};

const events: ConversationEvent[] = [
  { ...base, kind: "user_message", text: "Say hello." },
  { ...base, kind: "user_message", text: "See it.", attachments: [ATTACHMENT] },
  { ...base, kind: "text", text: "Hello" },
  { ...base, kind: "tool_started", toolUseId: "toolu_1", name: "Bash", summary: "echo hello" },
  { ...base, kind: "tool_finished", toolUseId: "toolu_1", isError: false },
  {
    ...base,
    kind: "tool_started",
    toolUseId: "toolu_2",
    name: "Bash",
    summary: "ls",
    parentToolUseId: "toolu_1",
  },
  {
    ...base,
    kind: "tool_finished",
    toolUseId: "toolu_2",
    isError: false,
    parentToolUseId: "toolu_1",
  },
  { ...base, kind: "tool_finished", toolUseId: "toolu_1", isError: false, omittedSteps: 12 },
  { ...base, kind: "subagent_text", parentToolUseId: "toolu_1", text: "Review it.", isTask: true },
  { ...base, kind: "context_lost" },
  { ...base, kind: "model_used", model: "claude-sonnet-5-5" },
  { ...base, kind: "turn_started" },
  { ...base, kind: "turn_started", commit: "3f2a91c0d4e5f60718293a4b5c6d7e8f90a1b2c3" },
  { ...base, kind: "turn_completed" },
  { ...base, kind: "turn_stopped" },
  { ...base, kind: "turn_cancelled" },
  { ...base, kind: "turn_cancelled", stopOf: "7c9e6679-7425-40de-944b-e07fc1f90ae7" },
  { ...base, kind: "turn_failed", message: "The agent disconnected, turn lost." },
  { ...base, kind: "question_asked", questionId: QUESTION_ID, questions: [QUESTION] },
  {
    ...base,
    kind: "question_asked",
    questionId: QUESTION_ID,
    questions: [QUESTION],
    timeoutSeconds: 300,
  },
  { ...base, kind: "question_closed", questionId: QUESTION_ID, outcome: "cancelled" },
  {
    ...base,
    kind: "question_closed",
    questionId: QUESTION_ID,
    outcome: "answered",
    reply: { kind: "message", text: "Do as you like." },
  },
];

/** Tells whether the schema accepts this value. */
function isAccepted(value: unknown): boolean {
  return ConversationEventSchema.safeParse(value).success;
}

describe("ConversationEventSchema", () => {
  it.each(events)("accepts a valid $kind event", (event) => {
    expect(ConversationEventSchema.parse(event)).toEqual(event);
  });

  it.each(events)("rejects an unknown field on a $kind event", (event) => {
    expect(isAccepted({ ...event, extra: true })).toBe(false);
  });

  it("rejects an unknown kind", () => {
    expect(isAccepted({ ...base, kind: "completed" })).toBe(false);
  });

  it("rejects a number that is not a positive integer", () => {
    expect(isAccepted({ ...base, kind: "turn_started", number: 0 })).toBe(false);
    expect(isAccepted({ ...base, kind: "turn_started", number: 1.5 })).toBe(false);
  });

  it("rejects a malformed date or turn identifier", () => {
    expect(isAccepted({ ...base, kind: "turn_started", at: "yesterday" })).toBe(false);
    expect(isAccepted({ ...base, kind: "turn_started", turnId: "1" })).toBe(false);
  });

  it("rejects a cancel by the stop of a turn whose id is not a UUID", () => {
    expect(isAccepted({ ...base, kind: "turn_cancelled", stopOf: "1" })).toBe(false);
  });

  it("bounds a user message like a request, and rejects a blank one", () => {
    const message = { ...base, kind: "user_message" };

    expect(isAccepted({ ...message, text: "a".repeat(MESSAGE_TEXT_MAX_LENGTH) })).toBe(true);
    expect(isAccepted({ ...message, text: "a".repeat(MESSAGE_TEXT_MAX_LENGTH + 1) })).toBe(false);
    expect(isAccepted({ ...message, text: " \n" })).toBe(false);
  });

  it("bounds the agent's text, which may be only line breaks", () => {
    const text = { ...base, kind: "text" };

    expect(isAccepted({ ...text, text: "\n\n" })).toBe(true);
    expect(isAccepted({ ...text, text: "a".repeat(EVENT_TEXT_MAX_LENGTH) })).toBe(true);
    expect(isAccepted({ ...text, text: "a".repeat(EVENT_TEXT_MAX_LENGTH + 1) })).toBe(false);
  });

  it("bounds a tool summary and a failure message", () => {
    const started = { ...base, kind: "tool_started", toolUseId: "1", name: "Bash" };
    const failed = { ...base, kind: "turn_failed" };

    expect(isAccepted({ ...started, summary: "a".repeat(TOOL_SUMMARY_MAX_LENGTH + 1) })).toBe(
      false,
    );
    expect(isAccepted({ ...failed, message: "a".repeat(FAILURE_MESSAGE_MAX_LENGTH + 1) })).toBe(
      false,
    );
  });
});
