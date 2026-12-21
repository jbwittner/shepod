import { z } from "zod";

import {
  AgentNameSchema,
  MissingItemsSchema,
  VERSION_MAX_LENGTH,
} from "../agent-protocol/hello.ts";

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
  /** Set while online: true when the agent speaks the previous contract version. */
  needsUpdate: z.boolean().optional(),
  /** Set while online: what the agent lacks to work. */
  missing: MissingItemsSchema.optional(),
});

/** Response of GET /api/agents: every agent the core knows, online or not. */
export const AgentListSchema = z.strictObject({
  agents: z.array(AgentSummarySchema).max(AGENT_LIST_MAX),
});

export type AgentSummary = z.infer<typeof AgentSummarySchema>;
export type AgentList = z.infer<typeof AgentListSchema>;
