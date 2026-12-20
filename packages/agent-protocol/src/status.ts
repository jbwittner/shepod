import { z } from "zod";
import { AgentNameSchema } from "./hello.ts";

/** Response of the agent's GET /livez: the process responds. */
export const AgentLiveSchema = z.strictObject({
  status: z.literal("ok"),
});

/** Response of the agent's GET /readyz: 200 when ready, 503 with the names of what is missing otherwise. */
export const AgentReadySchema = z.strictObject({
  status: z.enum(["ready", "not_ready"]),
  missing: z.array(z.string().max(128)).max(32),
});

/** State of the agent's WebSocket to the core. */
export const ConnectionStateSchema = z.strictObject({
  state: z.enum(["connecting", "connected", "disconnected"]),
  /** When the connection entered this state (ISO 8601). */
  since: z.iso.datetime(),
  /** Why the last connection ended, if it ended badly. */
  lastError: z.string().max(512).optional(),
});

/** Response of the agent's GET /status, authenticated with the agent's core token. */
export const AgentStatusSchema = z.strictObject({
  agent: AgentNameSchema,
  agentVersion: z.string().min(1).max(64),
  protocolVersion: z.number().int().positive(),
  instanceId: z.uuid(),
  startedAt: z.iso.datetime(),
  connection: ConnectionStateSchema,
});

export type AgentLive = z.infer<typeof AgentLiveSchema>;
export type AgentReady = z.infer<typeof AgentReadySchema>;
export type ConnectionState = z.infer<typeof ConnectionStateSchema>;
export type AgentStatus = z.infer<typeof AgentStatusSchema>;
