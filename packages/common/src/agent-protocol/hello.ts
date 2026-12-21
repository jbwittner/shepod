import { z } from "zod";

import { MessageType } from "./message-type.ts";

/** Longest agent name: a DNS label, since it also names a Kubernetes namespace and a service. */
export const AGENT_NAME_MAX_LENGTH = 63;

/** DNS label format: lowercase letters and digits, with dashes inside only. */
export const AGENT_NAME_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/** Longest version string an agent may announce. */
export const VERSION_MAX_LENGTH = 64;

/** Agent name, the same as its entry in the core's SHEPOD_CORE_TOKENS. */
export const AgentNameSchema = z
  .string()
  .min(1)
  .max(AGENT_NAME_MAX_LENGTH)
  .regex(AGENT_NAME_PATTERN);

/** First message of an agent when it opens the WebSocket. */
export const HelloSchema = z.strictObject({
  type: z.literal(MessageType.hello),
  agent: AgentNameSchema,
  /** Version of the core ↔ agent contract the agent speaks. */
  protocolVersion: z.number().int().positive(),
  /** Version of the agent package (semver). */
  agentVersion: z.string().min(1).max(VERSION_MAX_LENGTH),
  /** Drawn at random on each worker startup: tells a reconnection from a second instance. */
  instanceId: z.uuid(),
});

export type Hello = z.infer<typeof HelloSchema>;
