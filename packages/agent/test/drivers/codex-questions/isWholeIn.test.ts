import { QUESTION_TEXT_MAX_LENGTH } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { isWholeIn, readQuestions } from "../../../src/drivers/codex-questions.ts";

const COLORS = { title: "Red or blue?", options: ["red", "blue"] };
const FIVE = [COLORS, COLORS, COLORS, COLORS, COLORS];

describe("isWholeIn", () => {
  it.each([
    ["each question has its card", { text: "t".repeat(3_000), questions: [COLORS, COLORS] }, true],
    ["the whole text fits", { text: "t".repeat(QUESTION_TEXT_MAX_LENGTH), questions: FIVE }, true],
    ["the text is cut", { text: "t".repeat(QUESTION_TEXT_MAX_LENGTH + 1), questions: FIVE }, false],
    [
      "one question is cut",
      { text: "t".repeat(3_000), questions: [{ title: "t".repeat(3_000) }] },
      false,
    ],
  ])("when %s", (_when, item, isWhole) => {
    expect(isWholeIn(item, readQuestions(item))).toBe(isWhole);
  });
});
