import { z } from "zod";

/** Longest agent name: a DNS label, since it also names a Kubernetes namespace and a service. */
export const AGENT_NAME_MAX_LENGTH = 63;

/** DNS label format: lowercase letters and digits, with dashes inside only. */
export const AGENT_NAME_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/** Longest agent version shown in the list. */
export const AGENT_VERSION_MAX_LENGTH = 64;

/** Most agents the list may hold. */
export const AGENT_LIST_MAX = 256;

/** States of an agent in the list. */
export const AgentState = { online: "online", offline: "offline" } as const;

/** An agent as the front end sees it in the list. */
export const AgentSummarySchema = z.strictObject({
  name: z.string().min(1).max(AGENT_NAME_MAX_LENGTH).regex(AGENT_NAME_PATTERN),
  state: z.enum(AgentState),
  /** When the agent entered this state (ISO 8601); absent if it never connected since startup. */
  since: z.iso.datetime().optional(),
  /** Set while online. */
  agentVersion: z.string().max(AGENT_VERSION_MAX_LENGTH).optional(),
  /** Set while online: true when the agent speaks the previous contract version. */
  needsUpdate: z.boolean().optional(),
});

/** Response of GET /api/agents: every agent the core knows, online or not. */
export const AgentListSchema = z.strictObject({
  agents: z.array(AgentSummarySchema).max(AGENT_LIST_MAX),
});

export type AgentSummary = z.infer<typeof AgentSummarySchema>;
export type AgentList = z.infer<typeof AgentListSchema>;
