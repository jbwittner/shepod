import { z } from "zod";

import { CommandEndSchema, CommandStartSchema } from "../agent-protocol/command-details.ts";
import { AgentNameSchema } from "../agent-protocol/hello.ts";
import { MessageTextSchema } from "../agent-protocol/message-text.ts";
import { CommitSchema, ModelNameSchema } from "../agent-protocol/profile.ts";
import {
  QUESTION_ASKED_FIELDS,
  QUESTION_CLOSED_FIELDS,
  QuestionReplySchema,
} from "../agent-protocol/questions.ts";
import {
  AgentEventKind,
  EventTextSchema,
  FAILURE_MESSAGE_MAX_LENGTH,
  FailureMessageSchema,
  MODEL_USED_FIELDS,
  SUBAGENT_TEXT_FIELDS,
  TOOL_FINISHED_FIELDS,
  TOOL_STARTED_FIELDS,
} from "../agent-protocol/turns.ts";
import { AttachmentIdsSchema, ShownAttachmentsSchema } from "./attachments.ts";

/** Longest title of a conversation. */
export const TITLE_MAX_LENGTH = 80;

/** Most conversations the list may hold. */
export const CONVERSATION_LIST_MAX = 500;

/** Longest explanation of a refused request. */
export const API_ERROR_MESSAGE_MAX_LENGTH = FAILURE_MESSAGE_MAX_LENGTH;

/** States of a conversation: running while a turn is, waiting when it waits for the user's answer. */
export const ConversationState = { idle: "idle", running: "running", waiting: "waiting" } as const;

/** A conversation between the user and one agent. */
export const ConversationSchema = z.strictObject({
  id: z.uuid(),
  agent: AgentNameSchema,
  title: z.string().max(TITLE_MAX_LENGTH),
  state: z.enum(ConversationState),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** The model chosen with the last message, even one no longer offered; absent for the agent's default. */
  model: ModelNameSchema.optional(),
});

/** Response of GET /api/conversations: the most recently active first. */
export const ConversationListSchema = z.strictObject({
  conversations: z.array(ConversationSchema).max(CONVERSATION_LIST_MAX),
});

/** Body of POST /api/conversations: the agent and the first message. */
export const NewConversationRequestSchema = z.strictObject({
  agent: AgentNameSchema,
  text: MessageTextSchema,
  /** The model that answers, among those of the agent; absent for its default. */
  model: ModelNameSchema.optional(),
  attachments: AttachmentIdsSchema.optional(),
});

/** Body of POST /api/conversations/<id>/turns: the next message. */
export const NewTurnRequestSchema = z.strictObject({
  text: MessageTextSchema,
  /** The model that answers; absent for the agent's default, whatever the messages before chose. */
  model: ModelNameSchema.optional(),
  attachments: AttachmentIdsSchema.optional(),
});

/** Body of POST /api/conversations/<id>/stop: the turn to stop, ignored when it no longer runs. */
export const StopTurnRequestSchema = z.strictObject({
  turnId: z.uuid(),
});

/** Body of POST /api/conversations/<id>/cancel: the message to cancel, refused once it has started. */
export const CancelTurnRequestSchema = z.strictObject({
  turnId: z.uuid(),
});

/** Body of POST /api/conversations/<id>/answer: the reply to the open question of a turn. */
export const AnswerRequestSchema = z.strictObject({
  turnId: z.uuid(),
  questionId: QUESTION_ASKED_FIELDS.questionId,
  reply: QuestionReplySchema,
});

/** Kinds of the events of a conversation's stream; those an agent reports keep their name. */
export const ConversationEventKind = {
  userMessage: "user_message",
  text: "text",
  toolStarted: AgentEventKind.toolStarted,
  toolFinished: AgentEventKind.toolFinished,
  subagentText: AgentEventKind.subagentText,
  contextLost: AgentEventKind.contextLost,
  modelUsed: AgentEventKind.modelUsed,
  questionAsked: AgentEventKind.questionAsked,
  questionClosed: AgentEventKind.questionClosed,
  turnStarted: "turn_started",
  turnCompleted: "turn_completed",
  turnStopped: "turn_stopped",
  turnFailed: "turn_failed",
  turnCancelled: "turn_cancelled",
} as const;

/** What every event of a conversation says; each variant stays a strict object. */
const EVENT_FIELDS: { number: z.ZodNumber; at: z.ZodISODateTime; turnId: z.ZodUUID } = {
  /** Position in the conversation, from 1 and without gaps. */
  number: z.number().int().positive(),
  at: z.iso.datetime(),
  turnId: z.uuid(),
};

/** One stored event of a conversation, as the SSE stream sends it. */
export const ConversationEventSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...EVENT_FIELDS,
    kind: z.literal(ConversationEventKind.userMessage),
    text: MessageTextSchema,
    attachments: ShownAttachmentsSchema.optional(),
  }),
  z.strictObject({
    ...EVENT_FIELDS,
    kind: z.literal(ConversationEventKind.text),
    text: EventTextSchema,
  }),
  z.strictObject({
    ...EVENT_FIELDS,
    kind: z.literal(ConversationEventKind.toolStarted),
    ...TOOL_STARTED_FIELDS,
  }),
  z.strictObject({
    ...EVENT_FIELDS,
    kind: z.literal(ConversationEventKind.toolFinished),
    ...TOOL_FINISHED_FIELDS,
  }),
  z.strictObject({
    ...EVENT_FIELDS,
    kind: z.literal(ConversationEventKind.subagentText),
    ...SUBAGENT_TEXT_FIELDS,
  }),
  z.strictObject({ ...EVENT_FIELDS, kind: z.literal(ConversationEventKind.contextLost) }),
  z.strictObject({
    ...EVENT_FIELDS,
    kind: z.literal(ConversationEventKind.modelUsed),
    ...MODEL_USED_FIELDS,
  }),
  z.strictObject({
    ...EVENT_FIELDS,
    kind: z.literal(ConversationEventKind.questionAsked),
    ...QUESTION_ASKED_FIELDS,
  }),
  z.strictObject({
    ...EVENT_FIELDS,
    kind: z.literal(ConversationEventKind.questionClosed),
    ...QUESTION_CLOSED_FIELDS,
  }),
  z.strictObject({
    ...EVENT_FIELDS,
    kind: z.literal(ConversationEventKind.turnStarted),
    /** The commit of the configuration the turn uses; absent without a repository. */
    commit: CommitSchema.optional(),
  }),
  z.strictObject({ ...EVENT_FIELDS, kind: z.literal(ConversationEventKind.turnCompleted) }),
  z.strictObject({ ...EVENT_FIELDS, kind: z.literal(ConversationEventKind.turnStopped) }),
  z.strictObject({
    ...EVENT_FIELDS,
    kind: z.literal(ConversationEventKind.turnFailed),
    message: FailureMessageSchema,
  }),
  z.strictObject({
    ...EVENT_FIELDS,
    kind: z.literal(ConversationEventKind.turnCancelled),
    /** The turn whose stop cancelled this message; absent when the user cancelled it alone. */
    stopOf: z.uuid().optional(),
  }),
]);

/** Body of GET /api/conversations/<id>/commands/<number>; empty when nothing was kept. */
export const CommandDetailsSchema = z.strictObject({
  ...CommandStartSchema.shape,
  ...CommandEndSchema.shape,
});

/** Why the core refuses a message, its cancel, an answer or a check of the repository. */
export const ApiErrorCode = {
  agentOffline: "agent_offline",
  /** The core no longer knows the agent of the conversation. */
  agentRemoved: "agent_removed",
  agentNotReady: "agent_not_ready",
  agentNeedsUpdate: "agent_needs_update",
  /** The configuration repository gives this agent nothing it can use. */
  agentNotConfigured: "agent_not_configured",
  /** The agent does not offer the model chosen for the message. */
  modelNotOffered: "model_not_offered",
  /** The question answered is no longer open. */
  questionClosed: "question_closed",
  /** The message to cancel has started, ended or been cancelled already. */
  turnNotWaiting: "turn_not_waiting",
  /** A file of the message is no longer in the core. */
  attachmentMissing: "attachment_missing",
  /** A file of the message belongs to another conversation. */
  attachmentElsewhere: "attachment_elsewhere",
  /** The core follows no configuration repository: there is nothing to check. */
  noRepository: "no_repository",
  /** The agent could not say what changed, or not in time. */
  changesUnavailable: "changes_unavailable",
} as const;

/** Body of a 409 answer. */
export const ApiErrorSchema = z.strictObject({
  code: z.enum(ApiErrorCode),
  message: z.string().max(API_ERROR_MESSAGE_MAX_LENGTH),
});

export type Conversation = z.infer<typeof ConversationSchema>;
export type ConversationList = z.infer<typeof ConversationListSchema>;
export type NewConversationRequest = z.infer<typeof NewConversationRequestSchema>;
export type NewTurnRequest = z.infer<typeof NewTurnRequestSchema>;
export type StopTurnRequest = z.infer<typeof StopTurnRequestSchema>;
export type CancelTurnRequest = z.infer<typeof CancelTurnRequestSchema>;
export type AnswerRequest = z.infer<typeof AnswerRequestSchema>;
export type ConversationEvent = z.infer<typeof ConversationEventSchema>;
export type CommandDetails = z.infer<typeof CommandDetailsSchema>;
export type ApiError = z.infer<typeof ApiErrorSchema>;
