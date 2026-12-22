import {
  type AgentEvent,
  AgentEventKind,
  AgentEventSchema,
  cutText,
  EVENT_TEXT_MAX_LENGTH,
  FAILURE_MESSAGE_MAX_LENGTH,
  MODEL_NAME_MAX_LENGTH,
  TOOL_NAME_MAX_LENGTH,
  TOOL_SUMMARY_MAX_LENGTH,
  TOOL_USE_ID_MAX_LENGTH,
} from "@jbwittner/shepod-common";

/** Stands for a name or a tool's id that the driver left empty, which the contract refuses. */
const UNKNOWN = "unknown";

/** What the user reads when a turn failed without an explanation. */
const UNEXPLAINED_FAILURE_MESSAGE = "The agent failed without saying why.";

/**
 * The same event as the core accepts it: a long text split, the other fields cut; none for an
 * empty text. Rebuilt without the fields the contract does not know; throws on a malformed event.
 */
export function fitEvent(event: AgentEvent): AgentEvent[] {
  let fitted: AgentEvent[];
  if (event.kind === AgentEventKind.textDelta) {
    fitted = splitText(event.text);
  } else if (event.kind === AgentEventKind.toolStarted) {
    const toolUseId = fitName(event.toolUseId, TOOL_USE_ID_MAX_LENGTH);
    const name = fitName(event.name, TOOL_NAME_MAX_LENGTH);
    const summary = cutText(event.summary, TOOL_SUMMARY_MAX_LENGTH);
    fitted = [{ kind: event.kind, toolUseId, name, summary }];
  } else if (event.kind === AgentEventKind.toolFinished) {
    const toolUseId = fitName(event.toolUseId, TOOL_USE_ID_MAX_LENGTH);
    fitted = [{ kind: event.kind, toolUseId, isError: event.isError }];
  } else if (event.kind === AgentEventKind.modelUsed) {
    fitted = [{ kind: event.kind, model: fitName(event.model, MODEL_NAME_MAX_LENGTH) }];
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

/** A name or a tool's id within this length, never empty. */
function fitName(value: string, maxLength: number): string {
  let name = cutText(value, maxLength);
  if (name === "") {
    name = UNKNOWN;
  }
  return name;
}
