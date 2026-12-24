import { describe, expect, it } from "vitest";

import { unansweredText } from "../../../src/drivers/codex-questions.ts";

const DEFAULT_ANSWER = "Nobody answered. Decide by yourself, and say what you chose.";

describe("unansweredText", () => {
  it("names each question on its line, then tells Codex to decide", () => {
    const questions = [{ title: "Red or blue?", options: ["red"] }, { title: "Which\nsize?" }];
    expect(unansweredText({ text: "Two questions", questions })).toBe(
      `Red or blue?\nWhich size?\n${DEFAULT_ANSWER}`,
    );
  });

  it("cuts a title longer than 200 characters", () => {
    const questions = [{ title: "t".repeat(200) }, { title: "u".repeat(201) }];
    expect(unansweredText({ text: "Long", questions })).toBe(
      `${"t".repeat(200)}\n${"u".repeat(200)}\n${DEFAULT_ANSWER}`,
    );
  });
});
