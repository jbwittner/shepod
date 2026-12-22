import {
  type AgentSummary,
  ApiErrorSchema,
  type Conversation,
  ConversationListSchema,
  ConversationPath,
  ConversationSchema,
  CorePath,
  HttpStatus,
  MESSAGE_TEXT_MAX_LENGTH,
  type NewConversationRequest,
  type NewTurnRequest,
  type SelectableModel,
  type StopTurnRequest,
} from "@jbwittner/shepod-common";

import { type Fetcher, JSON_HEADERS } from "./session.ts";

/** What sending a message gave: what the core answered, or why it was refused, in words for the user. */
export type SendResult<T> = { ok: true; value: T } | { ok: false; message: string };

/** What reading one conversation gave. */
export const ReadStatus = { found: "found", notFound: "not_found", unread: "unread" } as const;

/** A conversation as the core answers it; unread when the core did not give it for any other reason. */
export type ConversationRead =
  | { status: typeof ReadStatus.found; conversation: Conversation }
  | { status: typeof ReadStatus.notFound }
  | { status: typeof ReadStatus.unread };

/** The conversations with one agent; no summary when the core no longer knows the agent. */
export type AgentGroup = {
  name: string;
  agent: AgentSummary | undefined;
  conversations: Conversation[];
};

/** Shown when the core did not answer, or a proxy answered for it. */
const UNREACHABLE_MESSAGE = "The core cannot be reached. Try again in a moment.";

/** Statuses a proxy answers when the core behind it does not. */
const PROXY_ERROR_STATUSES: readonly number[] = [502, 504];

/** Writes a number of characters the way the page's language does: 20,000. */
const COUNT_FORMAT = new Intl.NumberFormat("en");

/**
 * Why this message cannot be sent, in words for the user; undefined when it can. The words do not
 * change with each character: a screen reader would read them again each time.
 */
export function messageProblem(text: string): string | undefined {
  let problem: string | undefined;
  if (text.trim() === "") {
    problem = "Write a message first.";
  } else if (text.length > MESSAGE_TEXT_MAX_LENGTH) {
    const maximum = COUNT_FORMAT.format(MESSAGE_TEXT_MAX_LENGTH);
    problem = `This message is too long: ${maximum} characters at most.`;
  }
  return problem;
}

/** How long this message is, next to the most it may be: "21,500 / 20,000 characters". */
export function characterCount(text: string): string {
  const length = COUNT_FORMAT.format(text.length);
  const maximum = COUNT_FORMAT.format(MESSAGE_TEXT_MAX_LENGTH);
  return `${length} / ${maximum} characters`;
}

/** Starts a conversation with this agent and this first message; no model means the profile's. Never throws. */
export async function startConversation(
  agent: string,
  text: string,
  model: SelectableModel | undefined,
  fetcher: Fetcher,
): Promise<SendResult<Conversation>> {
  const request: NewConversationRequest = { agent, text };
  if (model !== undefined) {
    request.model = model;
  }
  const posted = await postMessage(CorePath.conversations, request, HttpStatus.created, fetcher);
  let result: SendResult<Conversation>;
  if (posted.ok) {
    const conversation = ConversationSchema.safeParse(await readBody(posted.value));
    if (conversation.success) {
      result = { ok: true, value: conversation.data };
    } else {
      const message = "The core gave an answer this page does not understand. Reload the page.";
      result = { ok: false, message };
    }
  } else {
    result = posted;
  }
  return result;
}

/** Sends this message, which waits for its turn; no model means the profile's. Never throws. */
export async function sendMessage(
  id: string,
  text: string,
  model: SelectableModel | undefined,
  fetcher: Fetcher,
): Promise<SendResult<undefined>> {
  const request: NewTurnRequest = { text };
  if (model !== undefined) {
    request.model = model;
  }
  const path = ConversationPath.turns(encodeURIComponent(id));
  const posted = await postMessage(path, request, HttpStatus.accepted, fetcher);
  let result: SendResult<undefined>;
  if (posted.ok) {
    result = { ok: true, value: undefined };
  } else {
    result = posted;
  }
  return result;
}

/** Posts a message, and gives the core's answer if it has this status, or why the message was refused. */
async function postMessage(
  path: string,
  request: NewConversationRequest | NewTurnRequest,
  expectedStatus: number,
  fetcher: Fetcher,
): Promise<SendResult<Response>> {
  let result: SendResult<Response>;
  const problem = messageProblem(request.text);
  if (problem === undefined) {
    try {
      const response = await fetcher(path, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(request),
      });
      if (response.status === expectedStatus) {
        result = { ok: true, value: response };
      } else {
        result = { ok: false, message: await refusalMessage(path, response) };
      }
    } catch {
      result = { ok: false, message: UNREACHABLE_MESSAGE };
    }
  } else {
    result = { ok: false, message: problem };
  }
  return result;
}

/** Why the core refused a message posted to this path: its own words when it gives a reason. */
async function refusalMessage(path: string, response: Response): Promise<string> {
  let message = "The core refused this message.";
  if (response.status === HttpStatus.conflict) {
    const refusal = ApiErrorSchema.safeParse(await readBody(response));
    if (refusal.success) {
      message = refusal.data.message;
    }
  } else if (response.status === HttpStatus.unauthorized) {
    message = "Your session has ended. Copy your message, then sign in again.";
  } else if (response.status === HttpStatus.notFound && path === CorePath.conversations) {
    message = "The core no longer knows this agent.";
  } else if (response.status === HttpStatus.notFound) {
    message = "The core no longer knows this conversation.";
  } else if (response.status === HttpStatus.serviceUnavailable) {
    // The write may have reached the database although its answer did not come back.
    message =
      "The database is unavailable. Your message may have been recorded: check before sending it again.";
  } else if (PROXY_ERROR_STATUSES.includes(response.status)) {
    message = UNREACHABLE_MESSAGE;
  }
  return message;
}

/** Asks the core to stop this turn; false when it refuses or does not answer, so the turn goes on. */
export async function stopTurn(id: string, turnId: string, fetcher: Fetcher): Promise<boolean> {
  let isAccepted = false;
  const request: StopTurnRequest = { turnId };
  try {
    const response = await fetcher(ConversationPath.stop(encodeURIComponent(id)), {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    isAccepted = response.status === HttpStatus.accepted;
  } catch {
    // The core could not be reached: the turn goes on, so isAccepted stays false.
  }
  return isAccepted;
}

/** The conversations, the most recently active first; undefined when the core does not give them. */
export async function readConversations(fetcher: Fetcher): Promise<Conversation[] | undefined> {
  let conversations: Conversation[] | undefined;
  try {
    const response = await fetcher(CorePath.conversations);
    const list = ConversationListSchema.safeParse(await readBody(response));
    if (response.status === HttpStatus.ok && list.success) {
      conversations = list.data.conversations;
    }
  } catch {
    // The core could not be reached: there is no list to show.
  }
  return conversations;
}

/** Reads one conversation. An address that is no conversation's id is not found either. */
export async function readConversation(id: string, fetcher: Fetcher): Promise<ConversationRead> {
  let read: ConversationRead = { status: ReadStatus.unread };
  try {
    const response = await fetcher(ConversationPath.conversation(encodeURIComponent(id)));
    const isUnknown =
      response.status === HttpStatus.notFound || response.status === HttpStatus.badRequest;
    if (isUnknown) {
      read = { status: ReadStatus.notFound };
    } else if (response.status === HttpStatus.ok) {
      const conversation = ConversationSchema.safeParse(await readBody(response));
      if (conversation.success) {
        read = { status: ReadStatus.found, conversation: conversation.data };
      }
    }
  } catch {
    // The core could not be reached: the conversation stays unread.
  }
  return read;
}

/** The JSON body of this answer; undefined when it is not JSON. */
async function readBody(response: Response): Promise<unknown> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // Not JSON, or cut: the contract's schema refuses undefined.
  }
  return body;
}

/**
 * The conversations of each agent, in the order of both lists; those of an agent the core no longer
 * knows come last, so that they can still be read.
 */
export function groupByAgent(agents: AgentSummary[], conversations: Conversation[]): AgentGroup[] {
  const groups = new Map<string, AgentGroup>();
  for (const agent of agents) {
    groups.set(agent.name, { name: agent.name, agent, conversations: [] });
  }
  for (const conversation of conversations) {
    const name = conversation.agent;
    const group = groups.get(name) ?? { name, agent: undefined, conversations: [] };
    group.conversations.push(conversation);
    groups.set(name, group);
  }
  return [...groups.values()];
}
