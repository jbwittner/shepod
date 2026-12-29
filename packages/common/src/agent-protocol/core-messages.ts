import { z } from "zod";

import { ChangesRequestSchema } from "./changes.ts";
import { ConversationDeleteSchema, LossRequestSchema } from "./deletion.ts";
import { MessageType } from "./message-type.ts";
import { ConfigurationMessageSchema } from "./profile.ts";
import { QuestionAnswerSchema } from "./questions.ts";
import { ResumedTurnsSchema, TurnAckSchema, TurnStartSchema, TurnStopSchema } from "./turns.ts";

/** The core's answer to an accepted hello. */
export const WelcomeSchema = z.strictObject({
  type: z.literal(MessageType.welcome),
  /** Contract version of the core. */
  protocolVersion: z.number().int().positive(),
  /** The turns of the hello that go on; the agent stops the others. Never sent to version 5. */
  turns: ResumedTurnsSchema.optional(),
});

export type Welcome = z.infer<typeof WelcomeSchema>;

/** Every message the core sends to an agent. */
export const CoreMessageSchema = z.discriminatedUnion("type", [
  WelcomeSchema,
  ConfigurationMessageSchema,
  TurnStartSchema,
  TurnStopSchema,
  TurnAckSchema,
  QuestionAnswerSchema,
  ChangesRequestSchema,
  LossRequestSchema,
  ConversationDeleteSchema,
]);

export type CoreMessage = z.infer<typeof CoreMessageSchema>;

/** Close codes defined by the WebSocket standard (RFC 6455) that both sides use. */
export const StandardCloseCode = {
  /** The connection did its job and ends normally. */
  normal: 1000,
  /** The side that closes is shutting down. */
  goingAway: 1001,
} as const;

/**
 * The close reason of an agent that shuts down, which ends its turns. With the code alone, a proxy that
 * restarts could be taken for it.
 */
export const AGENT_SHUTDOWN_REASON = "agent shutting down";

/** Close code of an agent that lacks a configuration or a content: its next hello says what it holds. */
export const MISSING_CONFIGURATION_CLOSE_CODE = 4422;

/**
 * Close codes the core uses to reject an agent; the close reason carries a readable message.
 * 4000-4999 is the range the WebSocket standard leaves to applications.
 */
export const CloseCode = {
  /** Missing or unknown core token. */
  unauthorized: 4401,
  /** The first message is not a valid hello, or names another agent than the token. */
  invalidHello: 4400,
  /** The agent's contract version is neither the current one nor the previous one. */
  incompatibleVersion: 4426,
  /** Another instance of this agent is already connected. */
  alreadyConnected: 4409,
} as const;
