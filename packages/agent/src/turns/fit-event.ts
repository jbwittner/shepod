import {
  type AgentEvent,
  AgentEventKind,
  AgentEventSchema,
  cutText,
  EVENT_TEXT_MAX_LENGTH,
  FAILURE_MESSAGE_MAX_LENGTH,
  MODEL_NAME_MAX_LENGTH,
  OPTION_DESCRIPTION_MAX_LENGTH,
  OPTION_LABEL_MAX_LENGTH,
  OPTIONS_MAX,
  type Question,
  QUESTION_HEADER_MAX_LENGTH,
  QUESTION_TEXT_MAX_LENGTH,
  QUESTIONS_MAX,
  TOOL_NAME_MAX_LENGTH,
  TOOL_SUMMARY_MAX_LENGTH,
  TOOL_USE_ID_MAX_LENGTH,
} from "@jbwittner/shepod-common";

/** Stands for a name or a tool's id that the driver left empty, which the contract refuses. */
const UNKNOWN = "unknown";

/** What the user reads when a turn failed without an explanation. */
const UNEXPLAINED_FAILURE_MESSAGE = "The agent failed without saying why.";

/**
 * The same event as the core accepts it: a long text split, the other fields and lists cut;
 * none for an empty text. Rebuilt without unknown fields; throws on a malformed event.
 */
export function fitEvent(event: AgentEvent): AgentEvent[] {
  let fitted: AgentEvent[] = [];
  if (event.kind === AgentEventKind.textDelta) {
    fitted = splitText(event.text);
  } else if (event.kind === AgentEventKind.subagentText) {
    // Cut, not split: two events would be read as two messages.
    const text = cutText(event.text, EVENT_TEXT_MAX_LENGTH);
    const parentToolUseId = fitName(event.parentToolUseId, TOOL_USE_ID_MAX_LENGTH);
    if (text !== "") {
      fitted = [{ kind: event.kind, parentToolUseId, text, isTask: event.isTask }];
    }
  } else if (event.kind === AgentEventKind.toolStarted) {
    const toolUseId = fitName(event.toolUseId, TOOL_USE_ID_MAX_LENGTH);
    const name = fitName(event.name, TOOL_NAME_MAX_LENGTH);
    const summary = cutText(event.summary, TOOL_SUMMARY_MAX_LENGTH);
    const started: AgentEvent = { kind: event.kind, toolUseId, name, summary };
    if (event.parentToolUseId !== undefined) {
      started.parentToolUseId = fitName(event.parentToolUseId, TOOL_USE_ID_MAX_LENGTH);
    }
    // Cut by the driver, once its tokens are hidden.
    if (event.details !== undefined) {
      started.details = event.details;
    }
    fitted = [started];
  } else if (event.kind === AgentEventKind.toolFinished) {
    const toolUseId = fitName(event.toolUseId, TOOL_USE_ID_MAX_LENGTH);
    const finished: AgentEvent = { kind: event.kind, toolUseId, isError: event.isError };
    if (event.parentToolUseId !== undefined) {
      finished.parentToolUseId = fitName(event.parentToolUseId, TOOL_USE_ID_MAX_LENGTH);
    }
    if (event.omittedSteps !== undefined) {
      finished.omittedSteps = event.omittedSteps;
    }
    if (event.details !== undefined) {
      finished.details = event.details;
    }
    fitted = [finished];
  } else if (event.kind === AgentEventKind.modelUsed) {
    fitted = [{ kind: event.kind, model: fitName(event.model, MODEL_NAME_MAX_LENGTH) }];
  } else if (event.kind === AgentEventKind.questionAsked) {
    const questions = event.questions.slice(0, QUESTIONS_MAX).map(fitQuestion);
    const asked: AgentEvent = { kind: event.kind, questionId: event.questionId, questions };
    if (event.timeoutSeconds !== undefined) {
      asked.timeoutSeconds = event.timeoutSeconds;
    }
    fitted = [asked];
  } else if (event.kind === AgentEventKind.questionClosed) {
    const { kind, questionId, outcome } = event;
    const closed: AgentEvent = { kind, questionId, outcome };
    if (event.reply !== undefined) {
      closed.reply = event.reply;
    }
    fitted = [closed];
  } else if (event.kind === AgentEventKind.failed) {
    let message = cutText(event.message, FAILURE_MESSAGE_MAX_LENGTH);
    if (message.trim() === "") {
      message = UNEXPLAINED_FAILURE_MESSAGE;
    }
    fitted = [{ kind: event.kind, message }];
  } else {
    fitted = [{ kind: event.kind }];
  }
  // A driver translates what an SDK gives, whose types may be wrong once running.
  return fitted.map((each) => AgentEventSchema.parse(each));
}

/** The text in as many events as it needs, never cut in the middle of a character; throws if not a text. */
function splitText(text: unknown): AgentEvent[] {
  // Checked before the loop, which would never end on a list.
  if (typeof text !== "string") {
    throw new TypeError("the text of an event is not a text");
  }
  const events: AgentEvent[] = [];
  let rest = text;
  while (rest !== "") {
    const part = cutText(rest, EVENT_TEXT_MAX_LENGTH);
    rest = rest.slice(part.length);
    events.push({ kind: AgentEventKind.textDelta, text: part });
  }
  return events;
}

/** The question with its texts cut, and the choices beyond the most accepted left out. */
function fitQuestion(question: Question): Question {
  const options = question.options.slice(0, OPTIONS_MAX).map((option) => ({
    label: cutText(option.label, OPTION_LABEL_MAX_LENGTH),
    description: cutText(option.description, OPTION_DESCRIPTION_MAX_LENGTH),
  }));
  return {
    question: cutText(question.question, QUESTION_TEXT_MAX_LENGTH),
    header: cutText(question.header, QUESTION_HEADER_MAX_LENGTH),
    isMultiple: question.isMultiple,
    options,
  };
}

/** A name or a tool's id within this length, never empty. */
function fitName(value: string, maxLength: number): string {
  let name = cutText(value, maxLength);
  if (name === "") {
    name = UNKNOWN;
  }
  return name;
}
