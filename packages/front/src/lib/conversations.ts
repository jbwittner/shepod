import {
  type AgentSummary,
  type AnswerRequest,
  ApiErrorSchema,
  type Attachment,
  ATTACHMENTS_SIZE_MAX,
  type CancelTurnRequest,
  type CommandDetails,
  CommandDetailsSchema,
  type Conversation,
  ConversationListSchema,
  ConversationPath,
  ConversationSchema,
  ConversationState,
  CorePath,
  formatSize,
  HttpStatus,
  MESSAGE_TEXT_MAX_LENGTH,
  type NewConversationRequest,
  type NewTurnRequest,
  ReplyKind,
  type StopTurnRequest,
} from "@jbwittner/shepod-common";

import { type Fetcher, JSON_HEADERS, SESSION_ENDED_MESSAGE } from "./session.ts";

/** What sending a message gave: what the core answered, or why it was refused, in words for the user. */
export type SendResult<T> = { ok: true; value: T } | { ok: false; message: string };

/** Why a message is not cancelled: nothing says if it is, it no longer waits, or the core denies the request. */
export const CancelFailure = {
  unclear: "unclear",
  notWaiting: "not_waiting",
  denied: "denied",
} as const;

/** One of the values of CancelFailure. */
export type CancelFailureValue = (typeof CancelFailure)[keyof typeof CancelFailure];

/** What cancelling a message gave: nothing, or why it is not cancelled, in words for the user too. */
export type CancelResult =
  { ok: true; value: undefined } | { ok: false; message: string; failure: CancelFailureValue };

/** What asking for a stop gave: the core took it, nothing says if it did, or it denies the request. */
export const StopAnswer = { accepted: "accepted", unclear: "unclear", denied: "denied" } as const;

/** One of the values of StopAnswer. */
export type StopAnswerValue = (typeof StopAnswer)[keyof typeof StopAnswer];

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
export const UNREACHABLE_MESSAGE = "The core cannot be reached. Try again in a moment.";

/** Shown when the conversation of the address is gone. */
const UNKNOWN_CONVERSATION_MESSAGE = "The core no longer knows this conversation.";

/** Shown when a message could not be cancelled, or when nothing says that it was. */
const NOT_CANCELLED_MESSAGE = "The core could not cancel this message. Try again in a moment.";

/** Shown when a conversation could not be deleted. */
const NOT_DELETED_MESSAGE = "The core could not delete this conversation. Try again in a moment.";

/** Shown when the database failed: the deletion may have reached it although its answer was lost. */
const UNCLEAR_DELETION_MESSAGE =
  "The database is unavailable. The conversation may have been deleted: check before trying again.";

/** How many characters of a message name it in the label of its buttons. */
const MESSAGE_START_LENGTH = 40;

/** Statuses a proxy answers when the core behind it does not. */
export const PROXY_ERROR_STATUSES: readonly number[] = [502, 504];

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

/** The first characters of this message, which name it to a screen reader. */
export function messageStart(text: string): string {
  // By code points: a slice of the text could cut an emoji in two.
  return Array.from(text).slice(0, MESSAGE_START_LENGTH).join("");
}

/** How long this message is, next to the most it may be: "21,500 / 20,000 characters". */
export function characterCount(text: string): string {
  const length = COUNT_FORMAT.format(text.length);
  const maximum = COUNT_FORMAT.format(MESSAGE_TEXT_MAX_LENGTH);
  return `${length} / ${maximum} characters`;
}

/** Starts a conversation with this agent, this first message and its files; no model means its default. Never throws. */
export async function startConversation(
  agent: string,
  text: string,
  model: string | undefined,
  fetcher: Fetcher,
  attachments: Attachment[] = [],
): Promise<SendResult<Conversation>> {
  const request: NewConversationRequest = { agent, text };
  if (model !== undefined) {
    request.model = model;
  }
  if (attachments.length > 0) {
    request.attachments = attachments.map((attachment) => attachment.id);
  }
  const posted = await postMessage(
    CorePath.conversations,
    request,
    text,
    HttpStatus.created,
    fetcher,
  );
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

/** Sends this message with its files, which waits for its turn; no model means the agent's default. Never throws. */
export async function sendMessage(
  id: string,
  text: string,
  model: string | undefined,
  fetcher: Fetcher,
  attachments: Attachment[] = [],
): Promise<SendResult<undefined>> {
  const request: NewTurnRequest = { text };
  if (model !== undefined) {
    request.model = model;
  }
  if (attachments.length > 0) {
    request.attachments = attachments.map((attachment) => attachment.id);
  }
  const path = ConversationPath.turns(encodeURIComponent(id));
  return postToConversation(path, request, text, fetcher);
}

/** Posts what the core only accepts, a message or a reply: nothing, or why it was refused. */
async function postToConversation(
  path: string,
  request: NewTurnRequest | AnswerRequest,
  writtenText: string | undefined,
  fetcher: Fetcher,
): Promise<SendResult<undefined>> {
  const posted = await postMessage(path, request, writtenText, HttpStatus.accepted, fetcher);
  let result: SendResult<undefined>;
  if (posted.ok) {
    result = { ok: true, value: undefined };
  } else {
    result = posted;
  }
  return result;
}

/** Posts a message or a reply: the core's answer if it has this status, or why it was refused. */
async function postMessage(
  path: string,
  request: NewConversationRequest | NewTurnRequest | AnswerRequest,
  writtenText: string | undefined,
  expectedStatus: number,
  fetcher: Fetcher,
): Promise<SendResult<Response>> {
  let result: SendResult<Response>;
  let problem: string | undefined;
  // Chosen labels are not a written message: there is nothing to check in them.
  const isWritten = writtenText !== undefined;
  if (isWritten) {
    problem = messageProblem(writtenText);
  }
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
        result = { ok: false, message: await refusalMessage(path, response, isWritten) };
      }
    } catch {
      result = { ok: false, message: UNREACHABLE_MESSAGE };
    }
  } else {
    result = { ok: false, message: problem };
  }
  return result;
}

/** Why the core refused what was posted to this path: a written message, or an answer made of choices. */
async function refusalMessage(
  path: string,
  response: Response,
  isWritten: boolean,
): Promise<string> {
  const posted = isWritten ? "message" : "answer";
  let message = `The core refused this ${posted}.`;
  if (response.status === HttpStatus.conflict) {
    const refusal = ApiErrorSchema.safeParse(await readBody(response));
    if (refusal.success) {
      message = refusal.data.message;
    }
  } else if (response.status === HttpStatus.payloadTooLarge) {
    message = `These files are too large together: ${formatSize(ATTACHMENTS_SIZE_MAX)} at most.`;
  } else if (response.status === HttpStatus.unauthorized) {
    message = SESSION_ENDED_MESSAGE;
  } else if (response.status === HttpStatus.notFound && path === CorePath.conversations) {
    message = "The core no longer knows this agent.";
  } else if (response.status === HttpStatus.notFound) {
    message = UNKNOWN_CONVERSATION_MESSAGE;
  } else if (response.status === HttpStatus.serviceUnavailable) {
    // The write may have reached the database although its answer did not come back.
    message = `The database is unavailable. Your ${posted} may have been recorded: check before sending it again.`;
  } else if (PROXY_ERROR_STATUSES.includes(response.status)) {
    message = UNREACHABLE_MESSAGE;
  }
  return message;
}

/** Gives the agent the user's reply to its open question. Never throws. */
export async function answerQuestion(
  id: string,
  request: AnswerRequest,
  fetcher: Fetcher,
): Promise<SendResult<undefined>> {
  let writtenText: string | undefined;
  if (request.reply.kind === ReplyKind.message) {
    writtenText = request.reply.text;
  }
  const path = ConversationPath.answer(encodeURIComponent(id));
  return postToConversation(path, request, writtenText, fetcher);
}

/** Asks the core to stop this turn; unclear when it fails or does not answer: the turn may stop. */
export async function stopTurn(
  id: string,
  turnId: string,
  fetcher: Fetcher,
): Promise<StopAnswerValue> {
  let answer: StopAnswerValue = StopAnswer.unclear;
  const request: StopTurnRequest = { turnId };
  try {
    const response = await fetcher(ConversationPath.stop(encodeURIComponent(id)), {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    const isDenied =
      response.status === HttpStatus.unauthorized || response.status === HttpStatus.notFound;
    if (response.status === HttpStatus.accepted) {
      answer = StopAnswer.accepted;
    } else if (isDenied) {
      answer = StopAnswer.denied;
    }
  } catch {
    // The core could not be reached, or its answer was lost: the stop stays unclear.
  }
  return answer;
}

/** Asks the core to cancel this message, which must still wait; gives why it did not. Never throws. */
export async function cancelMessage(
  id: string,
  turnId: string,
  fetcher: Fetcher,
): Promise<CancelResult> {
  let result: CancelResult = {
    ok: false,
    message: NOT_CANCELLED_MESSAGE,
    failure: CancelFailure.unclear,
  };
  const request: CancelTurnRequest = { turnId };
  try {
    const response = await fetcher(ConversationPath.cancel(encodeURIComponent(id)), {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(request),
    });
    if (response.status === HttpStatus.noContent) {
      result = { ok: true, value: undefined };
    } else if (response.status === HttpStatus.conflict) {
      const refusal = ApiErrorSchema.safeParse(await readBody(response));
      if (refusal.success) {
        const { message } = refusal.data;
        result = { ok: false, message, failure: CancelFailure.notWaiting };
      }
    } else if (response.status === HttpStatus.notFound) {
      result = {
        ok: false,
        message: UNKNOWN_CONVERSATION_MESSAGE,
        failure: CancelFailure.denied,
      };
    } else if (response.status === HttpStatus.unauthorized) {
      result = { ok: false, message: SESSION_ENDED_MESSAGE, failure: CancelFailure.denied };
    }
  } catch {
    // The core could not be reached: the result already says that the message is not cancelled.
  }
  return result;
}

/** Deletes this conversation for good; one that the core no longer knows is deleted too. Never throws. */
export async function deleteConversation(
  id: string,
  fetcher: Fetcher,
): Promise<SendResult<undefined>> {
  let result: SendResult<undefined> = { ok: false, message: NOT_DELETED_MESSAGE };
  try {
    const path = ConversationPath.conversation(encodeURIComponent(id));
    const { status } = await fetcher(path, { method: "DELETE" });
    const isGone = status === HttpStatus.noContent || status === HttpStatus.notFound;
    if (isGone) {
      result = { ok: true, value: undefined };
    } else if (status === HttpStatus.unauthorized) {
      result = { ok: false, message: SESSION_ENDED_MESSAGE };
    } else if (status === HttpStatus.serviceUnavailable) {
      result = { ok: false, message: UNCLEAR_DELETION_MESSAGE };
    } else if (PROXY_ERROR_STATUSES.includes(status)) {
      result = { ok: false, message: UNREACHABLE_MESSAGE };
    }
  } catch {
    result = { ok: false, message: UNREACHABLE_MESSAGE };
  }
  return result;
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

/**
 * What the core kept of the command that starts with the event of this number, empty when nothing was;
 * undefined when it does not give it. Never throws.
 */
export async function readCommandDetails(
  id: string,
  number: number,
  fetcher: Fetcher,
): Promise<CommandDetails | undefined> {
  let details: CommandDetails | undefined;
  try {
    const path = ConversationPath.command(encodeURIComponent(id), String(number));
    const response = await fetcher(path);
    const read = CommandDetailsSchema.safeParse(await readBody(response));
    if (response.status === HttpStatus.ok && read.success) {
      details = read.data;
    }
  } catch {
    // The core could not be reached: the details stay unread.
  }
  return details;
}

/** The JSON body of this answer; undefined when it is not JSON. */
export async function readBody(response: Response): Promise<unknown> {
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

/** The conversations the list of an agent shows: all of them, or those that wait when it is folded. */
export function shownConversations(
  conversations: Conversation[],
  isFolded: boolean,
): Conversation[] {
  let shown = conversations;
  if (isFolded) {
    shown = conversations.filter((one) => one.state === ConversationState.waiting);
  }
  return shown;
}

/** How many of these conversations wait for the user's answer. */
export function countWaiting(conversations: Conversation[]): number {
  return conversations.filter((one) => one.state === ConversationState.waiting).length;
}

/** Names the button that opens the list of conversations, and says how many wait for the user's answer. */
export function menuLabel(waitingCount: number): string {
  let label = "Conversations";
  if (waitingCount === 1) {
    label = `${label}, one waits for your answer`;
  } else if (waitingCount > 1) {
    label = `${label}, ${waitingCount} wait for your answer`;
  }
  return label;
}
