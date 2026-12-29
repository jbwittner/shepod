import { z } from "zod";

import { AGENT_MODELS_MAX } from "../agent-protocol/agent-messages.ts";
import {
  AgentNameSchema,
  MissingItemsSchema,
  VERSION_MAX_LENGTH,
} from "../agent-protocol/hello.ts";
import { ModelNameSchema, PROFILE_DESCRIPTION_MAX_LENGTH } from "../agent-protocol/profile.ts";
import { AgentProviderSchema } from "../agent-protocol/provider.ts";
import { FailureMessageSchema } from "../agent-protocol/turns.ts";

/** Most agents the list may hold. */
export const AGENT_LIST_MAX = 256;

/** States of an agent in the list. */
export const AgentState = { online: "online", offline: "offline" } as const;

/** An agent as the front end sees it in the list. */
export const AgentSummarySchema = z.strictObject({
  name: AgentNameSchema,
  state: z.enum(AgentState),
  /** When the agent entered this state (ISO 8601); absent if it never connected since startup. */
  since: z.iso.datetime().optional(),
  /** Set while online. */
  agentVersion: z.string().max(VERSION_MAX_LENGTH).optional(),
  /** Set while online: true when the agent is too old to take a turn. */
  needsUpdate: z.boolean().optional(),
  /** Set while online: what the agent lacks to work. */
  missing: MissingItemsSchema.optional(),
  /** What the agent is for, from its profile. */
  description: z.string().max(PROFILE_DESCRIPTION_MAX_LENGTH).optional(),
  /** Whose agent runs its turns, as it announced it last; absent if it never did since startup. */
  provider: AgentProviderSchema.optional(),
  /** Its default model, announced with its provider. */
  model: ModelNameSchema.optional(),
  /** The models it offers for a message, by full name; empty without a known provider. */
  models: z.array(ModelNameSchema).max(AGENT_MODELS_MAX),
  /** Why the configuration repository keeps this agent from taking a message. */
  configurationError: FailureMessageSchema.optional(),
  /** How many deleted conversations it still has on its disk; absent when none, or when not known. */
  pendingDeletions: z.number().int().nonnegative().optional(),
});

/** Response of GET /api/agents: every agent the core knows, online or not. */
export const AgentListSchema = z.strictObject({
  agents: z.array(AgentSummarySchema).max(AGENT_LIST_MAX),
});

export type AgentSummary = z.infer<typeof AgentSummarySchema>;
export type AgentList = z.infer<typeof AgentListSchema>;
