import { describe, expect, it } from "vitest";

import {
  type AgentEvent,
  AgentEventSchema,
  EVENT_TEXT_MAX_LENGTH,
  FAILURE_MESSAGE_MAX_LENGTH,
  MODEL_NAME_MAX_LENGTH,
  TOOL_NAME_MAX_LENGTH,
  TOOL_SUMMARY_MAX_LENGTH,
  TOOL_USE_ID_MAX_LENGTH,
} from "../../../src/index.ts";

const events: AgentEvent[] = [
  { kind: "text_delta", text: "Hello" },
  { kind: "tool_started", toolUseId: "toolu_1", name: "Bash", summary: "echo hello" },
  { kind: "tool_finished", toolUseId: "toolu_1", isError: false },
  { kind: "context_lost" },
  { kind: "model_used", model: "claude-sonnet-5-5" },
  { kind: "completed" },
  { kind: "stopped" },
  { kind: "failed", message: "The token was refused." },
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
