import { z } from "zod";

/** An agent as the front end sees it in the list. */
export const AgentSummarySchema = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(63)
    .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/),
  state: z.enum(["online", "offline"]),
  /** When the agent entered this state (ISO 8601); absent if it never connected since the core started. */
  since: z.iso.datetime().optional(),
  /** Set while online. */
  agentVersion: z.string().max(64).optional(),
  /** Set while online: true when the agent speaks the previous contract version. */
  needsUpdate: z.boolean().optional(),
});

/** Response of GET /api/agents: every agent the core knows, online or not. */
export const AgentListSchema = z.strictObject({
  agents: z.array(AgentSummarySchema).max(256),
});

export type AgentSummary = z.infer<typeof AgentSummarySchema>;
export type AgentList = z.infer<typeof AgentListSchema>;
