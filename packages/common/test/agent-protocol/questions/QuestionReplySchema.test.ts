import { describe, expect, it } from "vitest";

import {
  MESSAGE_TEXT_MAX_LENGTH,
  OPTION_LABEL_MAX_LENGTH,
  OPTIONS_MAX,
  QuestionReplySchema,
  QUESTIONS_MAX,
} from "../../../src/index.ts";

const choices = { kind: "choices", choices: [["Red"], ["S", "M, wide"]] };
const message = { kind: "message", text: "Do as you like." };

/** Tells whether the schema accepts this value. */
function isAccepted(value: unknown): boolean {
  return QuestionReplySchema.safeParse(value).success;
}

describe("QuestionReplySchema", () => {
  it.each([choices, message])("accepts a $kind reply", (reply) => {
    expect(QuestionReplySchema.parse(reply)).toEqual(reply);
  });

  it("refuses a blank or too long message, like any message of a user", () => {
    expect(isAccepted({ kind: "message", text: " " })).toBe(false);
    expect(isAccepted({ kind: "message", text: "a".repeat(MESSAGE_TEXT_MAX_LENGTH + 1) })).toBe(
      false,
    );
  });

  it("refuses the field of the other kind, and an unknown kind", () => {
    expect(isAccepted({ ...choices, text: "x" })).toBe(false);
    expect(isAccepted({ ...message, choices: [["Red"]] })).toBe(false);
    expect(isAccepted({ kind: "other", text: "x" })).toBe(false);
  });

  it("takes 1 to 4 lists of 1 to 10 labels, each bounded", () => {
    const label = "a".repeat(OPTION_LABEL_MAX_LENGTH);
    const list = Array.from({ length: OPTIONS_MAX }, () => label);
    const lists = Array.from({ length: QUESTIONS_MAX }, () => list);

    expect(QUESTIONS_MAX).toBe(4);
    expect(isAccepted({ kind: "choices", choices: lists })).toBe(true);
    expect(isAccepted({ kind: "choices", choices: [] })).toBe(false);
    expect(isAccepted({ kind: "choices", choices: [[]] })).toBe(false);
    expect(isAccepted({ kind: "choices", choices: [...lists, ["a"]] })).toBe(false);
    expect(isAccepted({ kind: "choices", choices: [Array(OPTIONS_MAX + 1).fill("a")] })).toBe(
      false,
    );
    expect(isAccepted({ kind: "choices", choices: [[`${label}a`]] })).toBe(false);
  });
});
