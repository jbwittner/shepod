import { describe, expect, it } from "vitest";

import { API_ERROR_MESSAGE_MAX_LENGTH, type ApiError, ApiErrorSchema } from "../../../src/index.ts";

const error: ApiError = { code: "agent_offline", message: "The agent is offline." };

/** Tells whether the schema accepts the valid error with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return ApiErrorSchema.safeParse({ ...error, ...changes }).success;
}

describe("ApiErrorSchema", () => {
  it.each([
    "agent_offline",
    "agent_not_ready",
    "agent_needs_update",
    "agent_not_configured",
    "agent_removed",
    "model_not_offered",
    "question_closed",
    "turn_not_waiting",
    "attachment_missing",
    "attachment_elsewhere",
  ])("accepts %s", (code) => {
    expect(isAccepted({ code })).toBe(true);
  });

  it("rejects an unknown code", () => {
    expect(isAccepted({ code: "agent_busy" })).toBe(false);
  });

  it("bounds the message", () => {
    expect(isAccepted({ message: "a".repeat(API_ERROR_MESSAGE_MAX_LENGTH) })).toBe(true);
    expect(isAccepted({ message: "a".repeat(API_ERROR_MESSAGE_MAX_LENGTH + 1) })).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(isAccepted({ extra: true })).toBe(false);
  });
});
