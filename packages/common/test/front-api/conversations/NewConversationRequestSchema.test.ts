import { describe, expect, it } from "vitest";

import {
  ATTACHMENTS_MAX,
  MESSAGE_TEXT_MAX_LENGTH,
  type NewConversationRequest,
  NewConversationRequestSchema,
} from "../../../src/index.ts";

const request: NewConversationRequest = { agent: "demo", text: "  Say hello.\n" };

/** Tells whether the schema accepts the valid request with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return NewConversationRequestSchema.safeParse({ ...request, ...changes }).success;
}

describe("NewConversationRequestSchema", () => {
  it("accepts a valid request and leaves its text untouched", () => {
    expect(NewConversationRequestSchema.parse(request)).toEqual(request);
  });

  it("bounds the text and rejects a blank one", () => {
    expect(isAccepted({ text: "a".repeat(MESSAGE_TEXT_MAX_LENGTH) })).toBe(true);
    expect(isAccepted({ text: "a".repeat(MESSAGE_TEXT_MAX_LENGTH + 1) })).toBe(false);
    expect(isAccepted({ text: " \n\t" })).toBe(false);
  });

  it("rejects a malformed agent name", () => {
    expect(isAccepted({ agent: "Agent_1" })).toBe(false);
  });

  it("accepts the name of any model, since the agent decides, but not an option of a command", () => {
    expect(isAccepted({ model: "claude-sonnet-5-6" })).toBe(true);
    expect(isAccepted({ model: "gpt-5.5" })).toBe(true);
    expect(isAccepted({ model: "--help" })).toBe(false);
  });

  it("accepts the ids of ten files at most, each one once", () => {
    const ids = Array.from({ length: ATTACHMENTS_MAX }, () => crypto.randomUUID());
    const [first = ""] = ids;
    const withFiles = { ...request, attachments: ids };
    expect(NewConversationRequestSchema.parse(withFiles)).toEqual(withFiles);
    const refused = [
      [],
      [...ids, crypto.randomUUID()],
      [first, first],
      [first, first.toUpperCase()],
      ["server.log"],
    ];
    for (const attachments of refused) {
      expect(NewConversationRequestSchema.safeParse({ ...request, attachments }).success).toBe(
        false,
      );
    }
  });

  it("rejects an unknown field", () => {
    expect(isAccepted({ extra: true })).toBe(false);
  });
});
