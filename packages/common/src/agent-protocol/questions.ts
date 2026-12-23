import { z } from "zod";

import { MessageTextSchema } from "./message-text.ts";
import { MessageType } from "./message-type.ts";

/** Longest text of a question. */
export const QUESTION_TEXT_MAX_LENGTH = 2_000;

/** Longest header of a question: the few words that name it. */
export const QUESTION_HEADER_MAX_LENGTH = 64;

/** Longest label of a choice. */
export const OPTION_LABEL_MAX_LENGTH = 200;

/** Longest description of a choice. */
export const OPTION_DESCRIPTION_MAX_LENGTH = 1_000;

/** Most questions asked at once. */
export const QUESTIONS_MAX = 4;

/** Most choices of one question. */
export const OPTIONS_MAX = 10;

/** Longest time limit of a question, one day. */
export const QUESTION_TIMEOUT_MAX_SECONDS = 86_400;

/** Forms of the user's reply to a question. */
export const ReplyKind = { choices: "choices", message: "message" } as const;

/** How a question ends. */
export const QuestionOutcome = {
  answered: "answered",
  timedOut: "timed_out",
  cancelled: "cancelled",
} as const;

/** One question the agent asks, with the choices it offers, which may be none. */
export const QuestionSchema = z.strictObject({
  question: z.string().max(QUESTION_TEXT_MAX_LENGTH),
  header: z.string().max(QUESTION_HEADER_MAX_LENGTH),
  /** True when several choices may be taken. */
  isMultiple: z.boolean(),
  options: z
    .array(
      z.strictObject({
        label: z.string().max(OPTION_LABEL_MAX_LENGTH),
        description: z.string().max(OPTION_DESCRIPTION_MAX_LENGTH),
      }),
    )
    .max(OPTIONS_MAX),
});

/** The position of an option in its question, from 0. */
const OptionPositionSchema = z
  .number()
  .int()
  .min(0)
  .max(OPTIONS_MAX - 1);

/**
 * The user's reply: for each question, in order, the positions of the chosen options, from 0; or an
 * ordinary message. Never their labels: once cut and redacted, two options may show the same one.
 */
export const QuestionReplySchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal(ReplyKind.choices),
    choices: z
      .array(z.array(OptionPositionSchema).min(1).max(OPTIONS_MAX))
      .min(1)
      .max(QUESTIONS_MAX),
  }),
  z.strictObject({ kind: z.literal(ReplyKind.message), text: MessageTextSchema }),
]);

/** What both contracts say when the agent asks. */
export const QUESTION_ASKED_FIELDS: {
  questionId: z.ZodUUID;
  questions: z.ZodArray<typeof QuestionSchema>;
  timeoutSeconds: z.ZodOptional<z.ZodNumber>;
} = {
  questionId: z.uuid(),
  questions: z.array(QuestionSchema).min(1).max(QUESTIONS_MAX),
  /** Time the user has to answer; absent without a limit. */
  timeoutSeconds: z.number().int().positive().max(QUESTION_TIMEOUT_MAX_SECONDS).optional(),
};

/** What both contracts say when a question ends. */
export const QUESTION_CLOSED_FIELDS: {
  questionId: z.ZodUUID;
  outcome: z.ZodEnum<typeof QuestionOutcome>;
  reply: z.ZodOptional<typeof QuestionReplySchema>;
} = {
  questionId: QUESTION_ASKED_FIELDS.questionId,
  outcome: z.enum(QuestionOutcome),
  /** There only when the question was answered. */
  reply: QuestionReplySchema.optional(),
};

/** The core gives an agent the user's reply to its open question. */
export const QuestionAnswerSchema = z.strictObject({
  type: z.literal(MessageType.questionAnswer),
  turnId: z.uuid(),
  questionId: QUESTION_ASKED_FIELDS.questionId,
  reply: QuestionReplySchema,
});

export type Question = z.infer<typeof QuestionSchema>;
export type QuestionReply = z.infer<typeof QuestionReplySchema>;
export type QuestionAnswer = z.infer<typeof QuestionAnswerSchema>;
