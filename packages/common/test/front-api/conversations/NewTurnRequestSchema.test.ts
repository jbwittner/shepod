import { describe, expect, it } from "vitest";

import {
  MESSAGE_TEXT_MAX_LENGTH,
  type NewTurnRequest,
  NewTurnRequestSchema,
} from "../../../src/index.ts";

const request: NewTurnRequest = { text: "  And again.\n" };

/** Tells whether the schema accepts a request with this text. */
function isAccepted(text: string): boolean {
  return NewTurnRequestSchema.safeParse({ text }).success;
}

describe("NewTurnRequestSchema", () => {
  it("accepts a valid request and leaves its text untouched", () => {
    expect(NewTurnRequestSchema.parse(request)).toEqual(request);
  });

  it("bounds the text and rejects a blank one", () => {
    expect(isAccepted("a".repeat(MESSAGE_TEXT_MAX_LENGTH))).toBe(true);
    expect(isAccepted("a".repeat(MESSAGE_TEXT_MAX_LENGTH + 1))).toBe(false);
    expect(isAccepted(" \n\t")).toBe(false);
  });

  it("accepts the name of any model, since the agent decides, but not an option of a command", () => {
    const chosen = { ...request, model: "gpt-5.5" };
    expect(NewTurnRequestSchema.parse(chosen)).toEqual(chosen);
    expect(NewTurnRequestSchema.safeParse({ ...request, model: "--help" }).success).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(NewTurnRequestSchema.safeParse({ ...request, extra: true }).success).toBe(false);
  });
});
