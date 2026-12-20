import { z } from "zod";

/** The core's answer to an accepted hello. */
export const WelcomeSchema = z.strictObject({
  type: z.literal("welcome"),
  /** Contract version of the core. */
  protocolVersion: z.number().int().positive(),
});

export type Welcome = z.infer<typeof WelcomeSchema>;

/**
 * Close codes the core uses to reject an agent. The close reason carries a human-readable message.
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
