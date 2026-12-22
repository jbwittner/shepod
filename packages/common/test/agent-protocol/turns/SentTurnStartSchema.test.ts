import { describe, expect, it } from "vitest";

import {
  MESSAGE_TEXT_MAX_LENGTH,
  type SentTurnStart,
  SentTurnStartSchema,
} from "../../../src/index.ts";

const turnStart: SentTurnStart = {
  type: "turn_start",
  conversationId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  turnId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11",
  text: "  Say hello.\n",
  hasHistory: false,
};

/** Tells whether the schema accepts the valid turn with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return SentTurnStartSchema.safeParse({ ...turnStart, ...changes }).success;
}

describe("SentTurnStartSchema", () => {
  it("accepts a valid message and leaves its text untouched", () => {
    expect(SentTurnStartSchema.parse(turnStart)).toEqual(turnStart);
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

  it("accepts the agent's configuration, and refuses a wrong one", () => {
    const configuration = {
      commit: "3f2a91c0d4e5f60718293a4b5c6d7e8f90a1b2c3",
      settings: { permissions: "read-only" },
      files: [],
    };

    expect(isAccepted({ configuration })).toBe(true);
    expect(isAccepted({ configuration: { ...configuration, commit: "main" } })).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(isAccepted({ extra: true })).toBe(false);
  });

  it("accepts a file with or without its content, but never without its digest", () => {
    const file = { path: "skills/a/SKILL.md", isExecutable: false, digest: "a".repeat(64) };
    const configurationWith = (one: object): Record<string, unknown> => ({
      configuration: { commit: "a".repeat(40), settings: { permissions: "all" }, files: [one] },
    });

    expect(isAccepted(configurationWith(file))).toBe(true);
    expect(isAccepted(configurationWith({ ...file, content: "YQ==" }))).toBe(true);
    expect(isAccepted(configurationWith({ ...file, digest: "a" }))).toBe(false);
    expect(isAccepted(configurationWith({ ...file, digest: undefined }))).toBe(false);
  });
});
