import { z } from "zod";

import { MessageType } from "./message-type.ts";
import { KnownContentsSchema, ModelNameSchema } from "./profile.ts";
import { AgentProviderSchema } from "./provider.ts";
import { HeldTurnsSchema } from "./turns.ts";

/** Longest agent name: a DNS label, since it also names a Kubernetes namespace and a service. */
export const AGENT_NAME_MAX_LENGTH = 63;

/** DNS label format: lowercase letters and digits, with dashes inside only. */
export const AGENT_NAME_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/** Longest version string an agent may announce. */
export const VERSION_MAX_LENGTH = 64;

/** Longest name of a missing item. */
export const MISSING_ITEM_MAX_LENGTH = 128;

/** Most missing items an agent reports. */
export const MISSING_ITEMS_MAX = 32;

/** Names of what an agent lacks to work: in its hello, its /readyz and the front end's list. */
export const MissingItemsSchema = z
  .array(z.string().max(MISSING_ITEM_MAX_LENGTH))
  .max(MISSING_ITEMS_MAX);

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
  /** What the agent lacks to work; absent from a version 1 agent. */
  missing: MissingItemsSchema.optional(),
  /** The contents of profiles it holds, which the core then does not send; absent before version 3. */
  knownContents: KnownContentsSchema.optional(),
  /** Whose agent runs its turns; absent before version 5, or when its setting is missing or wrong. */
  provider: AgentProviderSchema.optional(),
  /** Its default model; absent before version 5, or when its setting is missing or wrong. */
  model: ModelNameSchema.optional(),
  /** The turns it still holds, which the core goes on with or gives up; absent before version 6. */
  turns: HeldTurnsSchema.optional(),
});

export type Hello = z.infer<typeof HelloSchema>;

/**
 * The contract version of a hello, read before the rest. Not strict, unlike the other schemas: a
 * newer agent may send fields that this contract does not know, and must be told its version is refused.
 */
export const HelloVersionSchema = z.object({
  type: HelloSchema.shape.type,
  protocolVersion: HelloSchema.shape.protocolVersion,
});
