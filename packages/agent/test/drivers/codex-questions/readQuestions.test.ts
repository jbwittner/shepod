import {
  OPTION_LABEL_MAX_LENGTH,
  OPTIONS_MAX,
  QUESTION_TEXT_MAX_LENGTH,
  QUESTIONS_MAX,
  QuestionSchema,
} from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { type CodexQuestionItem, readQuestions } from "../../../src/drivers/codex-questions.ts";

const COLORS = { title: "Red or blue?", options: ["red", "blue"] };

/** A message with these questions, and a text longer than the contract takes. */
function longItem(questions: CodexQuestionItem["questions"]): CodexQuestionItem {
  return { text: `All of it. ${"é".repeat(QUESTION_TEXT_MAX_LENGTH)}`, questions };
}

/** As many texts as asked, all different. */
function texts(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `choice ${index}`);
}

describe("readQuestions", () => {
  it("gives each question with its choices, without a header nor a description", () => {
    const item = { text: "Red or blue?\n- red\n- blue", questions: [COLORS] };
    expect(readQuestions(item)).toEqual([
      {
        question: "Red or blue?",
        header: "",
        isMultiple: false,
        options: [
          { label: "red", description: "" },
          { label: "blue", description: "" },
        ],
      },
    ]);
  });

  it.each([[null], [undefined], [[]]])(
    "gives a question without a choice when it has %j",
    (options) => {
      const item = { text: "Which name?", questions: [{ title: "Which name?", options }] };
      expect(readQuestions(item)).toEqual([
        { question: "Which name?", header: "", isMultiple: false, options: [] },
      ]);
    },
  );

  it("keeps as many questions and choices as the contract takes, at their longest", () => {
    const labels = texts(OPTIONS_MAX - 1);
    const options = [...labels, "l".repeat(OPTION_LABEL_MAX_LENGTH)];
    const questions = Array.from({ length: QUESTIONS_MAX }, () => ({
      title: "t".repeat(QUESTION_TEXT_MAX_LENGTH),
      options,
    }));
    const read = readQuestions({ text: "All", questions });
    expect(read).toHaveLength(QUESTIONS_MAX);
    for (const question of read) {
      expect(QuestionSchema.safeParse(question).success).toBe(true);
      expect(question.options.map(({ label }) => label)).toEqual(options);
    }
  });

  it.each<[string, CodexQuestionItem["questions"]]>([
    ["too many questions", Array.from({ length: QUESTIONS_MAX + 1 }, () => COLORS)],
    ["too many choices", [COLORS, { title: "Which?", options: texts(OPTIONS_MAX + 1) }]],
    [
      "a choice too long",
      [{ title: "Which?", options: ["l".repeat(OPTION_LABEL_MAX_LENGTH + 1)] }],
    ],
    ["a title too long", [{ title: "t".repeat(QUESTION_TEXT_MAX_LENGTH + 1), options: null }]],
  ])("gives the whole text, cut, as one question without a choice for %s", (_why, questions) => {
    const item = longItem(questions);
    const read = readQuestions(item);
    expect(read).toEqual([
      {
        question: item.text.slice(0, QUESTION_TEXT_MAX_LENGTH),
        header: "",
        isMultiple: false,
        options: [],
      },
    ]);
    expect(QuestionSchema.safeParse(read[0]).success).toBe(true);
  });
});
