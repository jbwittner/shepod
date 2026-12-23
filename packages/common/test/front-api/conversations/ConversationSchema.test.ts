import { describe, expect, it } from "vitest";

import { type Conversation, ConversationSchema, TITLE_MAX_LENGTH } from "../../../src/index.ts";

const conversation: Conversation = {
  id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  agent: "demo",
  title: "Say hello.",
  state: "idle",
  createdAt: "2026-12-21T10:00:00.000Z",
  updatedAt: "2026-12-21T10:00:00.000Z",
};

/** Tells whether the schema accepts the valid conversation with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return ConversationSchema.safeParse({ ...conversation, ...changes }).success;
}

describe("ConversationSchema", () => {
  it("accepts a valid conversation, idle, running or waiting", () => {
    expect(ConversationSchema.parse(conversation)).toEqual(conversation);
    expect(isAccepted({ state: "running" })).toBe(true);
    expect(isAccepted({ state: "waiting" })).toBe(true);
    expect(isAccepted({ state: "failed" })).toBe(false);
  });

  it("bounds the title", () => {
    expect(TITLE_MAX_LENGTH).toBe(80);
    expect(isAccepted({ title: "a".repeat(TITLE_MAX_LENGTH) })).toBe(true);
    expect(isAccepted({ title: "a".repeat(TITLE_MAX_LENGTH + 1) })).toBe(false);
  });

  it("rejects a malformed identifier, agent name or date", () => {
    expect(isAccepted({ id: "../x" })).toBe(false);
    expect(isAccepted({ agent: "Agent_1" })).toBe(false);
    expect(isAccepted({ createdAt: "yesterday" })).toBe(false);
    expect(isAccepted({ updatedAt: "yesterday" })).toBe(false);
  });

  it("accepts a chosen model, even one that has left the list", () => {
    expect(isAccepted({ model: "claude-sonnet-5-6" })).toBe(true);
    expect(isAccepted({ model: "claude-retired-1" })).toBe(true);
    expect(isAccepted({ model: "" })).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(isAccepted({ extra: true })).toBe(false);
  });
});
