import { z } from "zod";

import { MessageType } from "./message-type.ts";
import { ConfigurationMessageSchema } from "./profile.ts";
import { QuestionAnswerSchema } from "./questions.ts";
import { TurnStartSchema, TurnStopSchema } from "./turns.ts";

/** The core's answer to an accepted hello. */
export const WelcomeSchema = z.strictObject({
  type: z.literal(MessageType.welcome),
  /** Contract version of the core. */
  protocolVersion: z.number().int().positive(),
});

export type Welcome = z.infer<typeof WelcomeSchema>;

/** Every message the core sends to an agent. */
export const CoreMessageSchema = z.discriminatedUnion("type", [
  WelcomeSchema,
  ConfigurationMessageSchema,
  TurnStartSchema,
  TurnStopSchema,
  QuestionAnswerSchema,
]);

export type CoreMessage = z.infer<typeof CoreMessageSchema>;

/** Close codes defined by the WebSocket standard (RFC 6455) that both sides use. */
export const StandardCloseCode = {
  /** The connection did its job and ends normally. */
  normal: 1000,
  /** The side that closes is shutting down. */
  goingAway: 1001,
} as const;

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
