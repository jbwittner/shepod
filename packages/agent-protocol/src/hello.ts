import { z } from "zod";

/** Agent name: a DNS label, since it also names a Kubernetes namespace and a Compose service. */
export const AgentNameSchema = z
  .string()
  .min(1)
  .max(63)
  .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/);

/** First message of an agent when it opens the WebSocket. */
export const HelloSchema = z.strictObject({
  type: z.literal("hello"),
  agent: AgentNameSchema,
  /** Version of the core ↔ agent contract the agent speaks. */
  protocolVersion: z.number().int().positive(),
  /** Version of the agent package (semver). */
  agentVersion: z.string().min(1).max(64),
  /** Drawn at random on each worker startup: tells a reconnection from a second instance. */
  instanceId: z.uuid(),
});

export type Hello = z.infer<typeof HelloSchema>;
