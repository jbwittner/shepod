import { OPTION_LABEL_MAX_LENGTH } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { answerText } from "../../../src/drivers/codex-questions.ts";

const COLORS = { title: "Red or blue?", options: ["red", "blue"] };
const SIZES = { title: "Which sizes?", options: ["small", "large", "huge"] };

describe("answerText", () => {
  it("names the choice after its question", () => {
    const item = { text: "Red or blue?", questions: [COLORS] };
    expect(answerText(item, { kind: "choices", choices: [[0]] })).toBe("Red or blue?: red");
  });

  it("gives one line for each question, with every choice taken", () => {
    const item = { text: "Two questions", questions: [COLORS, SIZES] };
    expect(answerText(item, { kind: "choices", choices: [[1], [0, 2]] })).toBe(
      "Red or blue?: blue\nWhich sizes?: small, huge",
    );
  });

  it("gives the labels of Codex whole, even those too long to be shown", () => {
    const label = "l".repeat(OPTION_LABEL_MAX_LENGTH + 1);
    const item = { text: "Which?", questions: [{ title: "Which?", options: [label] }] };
    expect(answerText(item, { kind: "choices", choices: [[0]] })).toBe(`Which?: ${label}`);
  });

  it("leaves out a choice that does not exist, and a question left without any", () => {
    const item = {
      text: "Three questions",
      questions: [COLORS, { title: "Which name?", options: null }, SIZES],
    };
    expect(answerText(item, { kind: "choices", choices: [[7, 0], [0]] })).toBe("Red or blue?: red");
  });

  it("gives the user's own words as they are", () => {
    const item = { text: "Red or blue?", questions: [COLORS] };
    const text = "  Neither:\n\ngreen. ";
    expect(answerText(item, { kind: "message", text })).toBe(text);
  });
});
