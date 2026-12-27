import type { CanUseTool, PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import {
  log,
  type Question,
  QuestionOutcome,
  type QuestionReply,
  ReplyKind,
} from "@jbwittner/shepod-common";
import { z } from "zod";

import type { DriverTurn } from "../turns/agent-driver.ts";
import { describeError } from "../turns/describe-error.ts";
import type { QuestionResult } from "../turns/question-desk.ts";
import { TokenRedactor } from "./token-redactor.ts";

/** Claude's tool that asks the user. */
export const QUESTION_TOOL = "AskUserQuestion";

/**
 * Tools whose use would come to nothing: the first ones promise work after the turn, when Claude's
 * process has ended, and nobody could approve a plan.
 */
const USELESS_TOOLS = [
  "Monitor",
  "Workflow",
  "CronCreate",
  "ScheduleWakeup",
  "EnterPlanMode",
  "ExitPlanMode",
];

/** What Claude reads when it asks to be allowed anything but a question. */
const NOT_APPROVED_MESSAGE = "Nobody can approve this here.";

/** What Claude reads when its question could not be shown to the user. */
const NOT_ASKED_MESSAGE =
  "The question could not be asked. Decide alone with your best judgment, and say what you chose.";

/** What Claude reads when the wait is over. */
const TIMED_OUT_MESSAGE =
  "Nobody replied in time. Decide alone with your best judgment, and say what you chose.";

/** What Claude reads when the turn is stopped during the wait. */
const CANCELLED_MESSAGE = "The question was cancelled.";

/** Between the choices taken for one question. */
const CHOICE_SEPARATOR = ", ";

/** What is read in the tool's input; its lengths are not checked, since the runner cuts long texts. */
const InputSchema = z.object({
  questions: z.array(
    z.object({
      question: z.string(),
      header: z.string(),
      multiSelect: z.boolean().default(false),
      options: z.array(z.object({ label: z.string(), description: z.string() })),
    }),
  ),
});

/** What is read in the input of Claude's tool. */
type QuestionInput = z.infer<typeof InputSchema>;

/** The tools closed to Claude; its questions too, unless the agent can ask the user. */
export function disallowedTools(canAsk: boolean): string[] {
  const tools = [...USELESS_TOOLS];
  if (!canAsk) {
    tools.push(QUESTION_TOOL);
  }
  return tools;
}

/**
 * What the SDK calls when Claude wants to be allowed something: asks the user the questions of
 * Claude, without these tokens, and refuses everything else. Never rejects.
 */
export function askUser(
  ask: NonNullable<DriverTurn["ask"]>,
  hiddenTokens: readonly string[],
): CanUseTool {
  const redactor = new TokenRedactor(() => hiddenTokens);
  return async (tool, input, { signal }): Promise<PermissionResult> => {
    let permission: PermissionResult = { behavior: "deny", message: NOT_APPROVED_MESSAGE };
    if (tool === QUESTION_TOOL) {
      permission = { behavior: "deny", message: NOT_ASKED_MESSAGE };
      const parsed = InputSchema.safeParse(input);
      if (parsed.success) {
        const { questions } = parsed.data;
        // The SDK may call before the driver has read, and given, the text that comes before.
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
        try {
          const result = await ask(toQuestions(questions, redactor), signal);
          permission = toPermission(result, questions, input);
        } catch (error: unknown) {
          const { name } = describeError(error);
          log("warn", "a question of Claude could not be asked", { error: name });
        }
      }
    }
    return permission;
  };
}

/** These questions as the contract describes them, without the token. */
function toQuestions(questions: QuestionInput["questions"], redactor: TokenRedactor): Question[] {
  return questions.map(({ question, header, multiSelect, options }) => ({
    question: redactor.redact(question),
    header: redactor.redact(header),
    isMultiple: multiSelect,
    options: options.map(({ label, description }) => ({
      label: redactor.redact(label),
      description: redactor.redact(description),
    })),
  }));
}

/** What Claude is told of this result: the reply, added to its own input, or why there is none. */
function toPermission(
  result: QuestionResult,
  questions: QuestionInput["questions"],
  input: Record<string, unknown>,
): PermissionResult {
  let permission: PermissionResult;
  if (result.outcome === QuestionOutcome.answered) {
    const { reply } = result;
    if (reply.kind === ReplyKind.choices) {
      const answers = toAnswers(questions, reply.choices);
      permission = { behavior: "allow", updatedInput: { ...input, answers } };
    } else {
      const updatedInput = { ...input, answers: {}, response: reply.text };
      permission = { behavior: "allow", updatedInput };
    }
  } else if (result.outcome === QuestionOutcome.timedOut) {
    permission = { behavior: "deny", message: TIMED_OUT_MESSAGE };
  } else {
    // Without the interruption, Claude Code calls the model once more after a stop.
    permission = { behavior: "deny", message: CANCELLED_MESSAGE, interrupt: true };
  }
  return permission;
}

/**
 * The labels of the choices under the text of each question, both as Claude wrote them, neither cut
 * nor redacted; a choice that does not exist is left out, and so is a question left without any.
 */
function toAnswers(
  questions: QuestionInput["questions"],
  choices: Extract<QuestionReply, { kind: typeof ReplyKind.choices }>["choices"],
): Record<string, string> {
  const answers: [string, string][] = [];
  for (const [index, { question, options }] of questions.entries()) {
    const labels: string[] = [];
    for (const position of choices[index] ?? []) {
      const option = options[position];
      if (option !== undefined) {
        labels.push(option.label);
      }
    }
    if (labels.length > 0) {
      answers.push([question, labels.join(CHOICE_SEPARATOR)]);
    }
  }
  return Object.fromEntries(answers);
}
