import {
  type AgentEvent,
  cutText,
  type Question,
  QUESTION_TEXT_MAX_LENGTH,
  type QuestionReply,
  QUESTIONS_MAX,
  QuestionSchema,
  ReplyKind,
} from "@jbwittner/shepod-common";
import { z } from "zod";

import { oneLine } from "./one-line.ts";

/** Between the choices taken for one question. */
const CHOICE_SEPARATOR = ", ";

/** Between a question and its answer. */
const ANSWER_SEPARATOR = ": ";

/** Between the answers to several questions, or their titles. */
const LINE_SEPARATOR = "\n";

/** What Codex reads when nobody answers its question, after the title that names it. */
const UNANSWERED_MESSAGE = "Nobody answered. Decide by yourself, and say what you chose.";

/** Longest part of a title that names its question to Codex. */
const NAMED_TITLE_MAX_LENGTH = 200;

/** What the contract takes at once. */
const QuestionsSchema = z.array(QuestionSchema).max(QUESTIONS_MAX);

/** Questions of Codex, as its message holds them; the text says all of them. */
export type CodexQuestionItem = {
  text: string;
  questions: { title: string; options?: string[] | null | undefined }[];
};

/** Tells a CodexQuestion from the events of the contract. */
export const CODEX_QUESTION = "codex_question";

/** A message of Codex that asks, ready to be shown in either way. */
export type CodexQuestion = {
  kind: typeof CODEX_QUESTION;
  /** As Codex wrote it: it may hold a token, and is only for the answer. */
  item: CodexQuestionItem;
  /** What a card shows, without any token. */
  questions: Question[];
  /** False when the card holds only a part of the message: the text is then shown too. */
  isWhole: boolean;
  /** What the conversation shows without a card: its text, without any token. */
  text: AgentEvent[];
};

/**
 * The questions of this message as the contract describes them. When it would refuse them, the whole
 * text is one question without a choice, cut: the user answers in words.
 */
export function readQuestions(item: CodexQuestionItem): Question[] {
  let questions: Question[] = item.questions.map(({ title, options }) => ({
    question: title,
    header: "",
    isMultiple: false,
    options: (options ?? []).map((label) => ({ label, description: "" })),
  }));
  if (!QuestionsSchema.safeParse(questions).success) {
    const question = cutText(item.text, QUESTION_TEXT_MAX_LENGTH);
    questions = [{ question, header: "", isMultiple: false, options: [] }];
  }
  return questions;
}

/**
 * What Codex is told of this reply: the user's own words, or a line for each question, with the labels
 * that Codex wrote. A choice that does not exist is left out, and so is a question left without any.
 */
export function answerText(item: CodexQuestionItem, reply: QuestionReply): string {
  let text: string;
  if (reply.kind === ReplyKind.message) {
    text = reply.text;
  } else {
    const lines: string[] = [];
    for (const [index, { title, options }] of item.questions.entries()) {
      const labels: string[] = [];
      for (const position of reply.choices[index] ?? []) {
        const label = options?.[position];
        if (label !== undefined) {
          labels.push(label);
        }
      }
      if (labels.length > 0) {
        lines.push(title + ANSWER_SEPARATOR + labels.join(CHOICE_SEPARATOR));
      }
    }
    text = lines.join(LINE_SEPARATOR);
  }
  return text;
}

/** Tells whether these questions, read from this message, hold all of it: nothing was cut nor left out. */
export function isWholeIn(item: CodexQuestionItem, questions: Question[]): boolean {
  const hasEachQuestion =
    questions.length === item.questions.length &&
    questions.every(({ question, options }, index) => {
      const original = item.questions[index];
      return question === original?.title && options.length === (original.options ?? []).length;
    });
  return hasEachQuestion || questions[0]?.question === item.text;
}

/** What Codex is told when it has no answer to this message: which questions, and to decide alone. */
export function unansweredText(item: CodexQuestionItem): string {
  const titles = item.questions.map(({ title }) => cutText(oneLine(title), NAMED_TITLE_MAX_LENGTH));
  return [...titles, UNANSWERED_MESSAGE].join(LINE_SEPARATOR);
}
