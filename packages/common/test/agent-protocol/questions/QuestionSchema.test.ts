import { describe, expect, it } from "vitest";

import {
  OPTION_DESCRIPTION_MAX_LENGTH,
  OPTION_LABEL_MAX_LENGTH,
  OPTIONS_MAX,
  type Question,
  QUESTION_HEADER_MAX_LENGTH,
  QUESTION_TEXT_MAX_LENGTH,
  QuestionSchema,
} from "../../../src/index.ts";

const option = { label: "Red", description: "A warm color." };
const question: Question = {
  question: "Which color?",
  header: "Color",
  isMultiple: false,
  options: [option],
};

/** Tells whether the schema accepts the valid question with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return QuestionSchema.safeParse({ ...question, ...changes }).success;
}

describe("QuestionSchema", () => {
  it("accepts a question, with or without options", () => {
    expect(QuestionSchema.parse(question)).toEqual(question);
    expect(isAccepted({ options: [] })).toBe(true);
  });

  it("bounds the question and its header", () => {
    expect(QUESTION_TEXT_MAX_LENGTH).toBe(2_000);
    expect(QUESTION_HEADER_MAX_LENGTH).toBe(64);
    expect(isAccepted({ question: "a".repeat(QUESTION_TEXT_MAX_LENGTH) })).toBe(true);
    expect(isAccepted({ question: "a".repeat(QUESTION_TEXT_MAX_LENGTH + 1) })).toBe(false);
    expect(isAccepted({ header: "a".repeat(QUESTION_HEADER_MAX_LENGTH) })).toBe(true);
    expect(isAccepted({ header: "a".repeat(QUESTION_HEADER_MAX_LENGTH + 1) })).toBe(false);
  });

  it("bounds the number of options, their label and their description", () => {
    expect(OPTIONS_MAX).toBe(10);
    expect(OPTION_LABEL_MAX_LENGTH).toBe(200);
    expect(OPTION_DESCRIPTION_MAX_LENGTH).toBe(1_000);
    expect(isAccepted({ options: Array(OPTIONS_MAX).fill(option) })).toBe(true);
    expect(isAccepted({ options: Array(OPTIONS_MAX + 1).fill(option) })).toBe(false);
    const longLabel = { ...option, label: "a".repeat(OPTION_LABEL_MAX_LENGTH + 1) };
    const longDescription = {
      ...option,
      description: "a".repeat(OPTION_DESCRIPTION_MAX_LENGTH + 1),
    };
    expect(isAccepted({ options: [longLabel] })).toBe(false);
    expect(isAccepted({ options: [longDescription] })).toBe(false);
  });

  it("rejects an unknown field, on the question and on an option", () => {
    expect(isAccepted({ extra: true })).toBe(false);
    expect(isAccepted({ options: [{ ...option, preview: "x" }] })).toBe(false);
  });
});
