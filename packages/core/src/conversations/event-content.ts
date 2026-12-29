import {
  type AgentEvent,
  AgentEventKind,
  type CommandDetails,
  type ConversationEvent,
  ConversationEventKind,
  type TurnAttachment,
} from "@jbwittner/shepod-common";

import { shownAttachment } from "../attachments/attachment-store.ts";

/** Omit applied to each variant of a union, which keeps it a union. */
type OmitFromEach<Union, Key extends PropertyKey> = Union extends unknown
  ? Omit<Union, Key>
  : never;

/** What an agent reports when a tool starts and when it ends, with the details of a command. */
type ToolStarted = Extract<AgentEvent, { kind: typeof AgentEventKind.toolStarted }>;
type ToolFinished = Extract<AgentEvent, { kind: typeof AgentEventKind.toolFinished }>;

/** What a conversation's event says, without its number, its date and its turn. */
export type EventContent = OmitFromEach<ConversationEvent, "number" | "at" | "turnId">;

/** A user's message as it is stored: its files with the digest that the agent checks. */
export type UserMessage = Omit<
  Extract<EventContent, { kind: typeof ConversationEventKind.userMessage }>,
  "attachments"
> & { attachments?: TurnAttachment[] | undefined };

/** What the store keeps of an event: what the front end receives, the details of a command and the digests of files. */
export type StoredContent =
  | Exclude<
      EventContent,
      { kind: ToolStarted["kind"] | ToolFinished["kind"] | UserMessage["kind"] }
    >
  | UserMessage
  | ToolStarted
  | ToolFinished;

/** The content of the start of a turn, with the commit of its agent's configuration if it has one. */
export function turnStartedContent(commit: string | undefined): StoredContent {
  const content: Extract<EventContent, { kind: typeof ConversationEventKind.turnStarted }> = {
    kind: ConversationEventKind.turnStarted,
  };
  if (commit !== undefined) {
    content.commit = commit;
  }
  return content;
}

/** Translates an event of the agents' contract into what is stored; shownContentOf gives what is shown. */
export function eventContentOf(event: AgentEvent): StoredContent {
  let content: StoredContent;
  if (event.kind === AgentEventKind.textDelta) {
    content = { kind: ConversationEventKind.text, text: event.text };
  } else if (event.kind === AgentEventKind.completed) {
    content = { kind: ConversationEventKind.turnCompleted };
  } else if (event.kind === AgentEventKind.stopped) {
    content = { kind: ConversationEventKind.turnStopped };
  } else if (event.kind === AgentEventKind.failed) {
    content = { kind: ConversationEventKind.turnFailed, message: event.message };
  } else {
    // context_lost, model_used, the texts of sub-agents and the tools' events, details aside, are the same in both contracts.
    content = event;
  }
  return content;
}

/** What the front end receives of this content: all but the details of a command, which it asks for, and the digests. */
export function shownContentOf(content: StoredContent): EventContent {
  let shown: EventContent;
  if (content.kind === ConversationEventKind.toolStarted) {
    const started = { ...content };
    delete started.details;
    shown = started;
  } else if (content.kind === ConversationEventKind.toolFinished) {
    const finished = { ...content };
    delete finished.details;
    shown = finished;
  } else if (content.kind === ConversationEventKind.userMessage) {
    const { kind, text, attachments } = content;
    shown = { kind, text };
    if (attachments !== undefined) {
      shown.attachments = attachments.map(shownAttachment);
    }
  } else {
    shown = content;
  }
  return shown;
}

/** What was kept of a command, from its start and its end if it has one; undefined when this starts no tool. */
export function detailsOf(
  start: StoredContent,
  end: StoredContent | undefined,
): CommandDetails | undefined {
  let details: CommandDetails | undefined;
  if (start.kind === ConversationEventKind.toolStarted) {
    details = { ...start.details };
    if (end?.kind === ConversationEventKind.toolFinished) {
      details = { ...details, ...end.details };
    }
  }
  return details;
}
