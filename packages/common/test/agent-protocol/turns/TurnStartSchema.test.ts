import { describe, expect, it } from "vitest";

import {
  ATTACHMENTS_MAX,
  MESSAGE_TEXT_MAX_LENGTH,
  type TurnStart,
  TurnStartSchema,
} from "../../../src/index.ts";

const turnStart: TurnStart = {
  type: "turn_start",
  conversationId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  turnId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11",
  text: "  Say hello.\n",
  hasHistory: false,
};

/** Tells whether the schema accepts the valid turn with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return TurnStartSchema.safeParse({ ...turnStart, ...changes }).success;
}

describe("TurnStartSchema", () => {
  it("accepts a valid message and leaves its text untouched", () => {
    expect(TurnStartSchema.parse(turnStart)).toEqual(turnStart);
  });

  it("bounds the text", () => {
    expect(MESSAGE_TEXT_MAX_LENGTH).toBe(20_000);
    expect(isAccepted({ text: "a".repeat(MESSAGE_TEXT_MAX_LENGTH) })).toBe(true);
    expect(isAccepted({ text: "a".repeat(MESSAGE_TEXT_MAX_LENGTH + 1) })).toBe(false);
  });

  it.each(["", " \n\t"])("rejects a blank text %j", (text) => {
    expect(isAccepted({ text })).toBe(false);
  });

  it("rejects identifiers that are not UUIDs, since one becomes a folder name", () => {
    expect(isAccepted({ conversationId: "../x" })).toBe(false);
    expect(isAccepted({ turnId: "1" })).toBe(false);
  });

  it("names the configuration to use, without carrying it", () => {
    expect(isAccepted({ configurationId: "a".repeat(64) })).toBe(true);
    expect(isAccepted({ configurationId: "main" })).toBe(false);
  });

  it("accepts the model chosen for the message", () => {
    expect(isAccepted({ model: "claude-opus-5-6" })).toBe(true);
  });

  it("rejects a model named like an option of a command", () => {
    expect(isAccepted({ model: "-p" })).toBe(false);
  });

  it("names the files of the message, from 1 to 10", () => {
    const file = {
      id: turnStart.turnId,
      name: "server.log",
      mediaType: "application/octet-stream",
      size: 5,
      digest: "a".repeat(64),
    };
    expect(ATTACHMENTS_MAX).toBe(10);
    expect(isAccepted({ attachments: [file] })).toBe(true);
    expect(isAccepted({ attachments: Array(ATTACHMENTS_MAX).fill(file) })).toBe(true);
    expect(isAccepted({ attachments: Array(ATTACHMENTS_MAX + 1).fill(file) })).toBe(false);
    expect(isAccepted({ attachments: [] })).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(isAccepted({ extra: true })).toBe(false);
  });
});
