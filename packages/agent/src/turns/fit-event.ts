import {
  type AgentEvent,
  AgentEventKind,
  cutText,
  EVENT_TEXT_MAX_LENGTH,
  FAILURE_MESSAGE_MAX_LENGTH,
  TOOL_NAME_MAX_LENGTH,
  TOOL_SUMMARY_MAX_LENGTH,
  TOOL_USE_ID_MAX_LENGTH,
} from "@jbwittner/shepod-common";

/** Stands for a tool's name or id that the driver left empty, which the contract refuses. */
const UNKNOWN = "unknown";

/** What the user reads when a turn failed without an explanation. */
const UNEXPLAINED_FAILURE_MESSAGE = "The agent failed without saying why.";

/**
 * The same event as the core accepts it: a long text split, the other fields cut; none for an
 * empty text. Each is rebuilt, since the core refuses an event with a field it does not know.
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
  } else if (event.kind === AgentEventKind.failed) {
    let message = cutText(event.message, FAILURE_MESSAGE_MAX_LENGTH);
    if (message.trim() === "") {
      message = UNEXPLAINED_FAILURE_MESSAGE;
    }
    fitted = [{ kind: event.kind, message }];
  } else {
    fitted = [{ kind: event.kind }];
  }
  return fitted;
}

/** The text in as many events as it needs, never cut in the middle of a character. */
function splitText(text: string): AgentEvent[] {
  const events: AgentEvent[] = [];
  let rest = text;
  while (rest !== "") {
    const part = cutText(rest, EVENT_TEXT_MAX_LENGTH);
    rest = rest.slice(part.length);
    events.push({ kind: AgentEventKind.textDelta, text: part });
  }
  return events;
}

/** A tool's name or id within this length, never empty. */
function fitName(value: string, maxLength: number): string {
  let name = cutText(value, maxLength);
  if (name === "") {
    name = UNKNOWN;
  }
  return name;
}
