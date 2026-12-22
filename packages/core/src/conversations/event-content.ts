import {
  type AgentEvent,
  AgentEventKind,
  type ConversationEvent,
  ConversationEventKind,
} from "@jbwittner/shepod-common";

/** Omit applied to each variant of a union, which keeps it a union. */
type OmitFromEach<Union, Key extends PropertyKey> = Union extends unknown
  ? Omit<Union, Key>
  : never;

/** What a conversation's event says, without its number, its date and its turn. */
export type EventContent = OmitFromEach<ConversationEvent, "number" | "at" | "turnId">;

/** The content of the start of a turn, with the commit of its agent's configuration if it has one. */
export function turnStartedContent(commit: string | undefined): EventContent {
  const content: Extract<EventContent, { kind: typeof ConversationEventKind.turnStarted }> = {
    kind: ConversationEventKind.turnStarted,
  };
  if (commit !== undefined) {
    content.commit = commit;
  }
  return content;
}

/** Translates an event of the agents' contract into the front end's. */
export function eventContentOf(event: AgentEvent): EventContent {
  let content: EventContent;
  if (event.kind === AgentEventKind.textDelta) {
    content = { kind: ConversationEventKind.text, text: event.text };
  } else if (event.kind === AgentEventKind.completed) {
    content = { kind: ConversationEventKind.turnCompleted };
  } else if (event.kind === AgentEventKind.stopped) {
    content = { kind: ConversationEventKind.turnStopped };
  } else if (event.kind === AgentEventKind.failed) {
    content = { kind: ConversationEventKind.turnFailed, message: event.message };
  } else {
    // The tools' events, context_lost and model_used are the same in both contracts.
    content = event;
  }
  return content;
}
