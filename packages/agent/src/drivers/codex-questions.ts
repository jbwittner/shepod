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

/** Between the choices taken for one question. */
const CHOICE_SEPARATOR = ", ";

/** Between a question and its answer. */
const ANSWER_SEPARATOR = ": ";

/** Between the answers to several questions. */
const LINE_SEPARATOR = "\n";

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
