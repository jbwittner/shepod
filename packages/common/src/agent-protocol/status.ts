import { z } from "zod";

import { AgentNameSchema, VERSION_MAX_LENGTH } from "./hello.ts";

/** Paths of the agent's HTTP API. */
export const AgentPath = {
  livez: "/livez",
  readyz: "/readyz",
  status: "/status",
} as const;

/** Value of the /livez answer, the same on the core and on each agent. */
export const LiveStatus = { ok: "ok" } as const;

/** Values of the agent's /readyz answer. */
export const ReadinessStatus = { ready: "ready", notReady: "not_ready" } as const;

/** States of the agent's WebSocket to the core. */
export const ConnectionStatus = {
  connecting: "connecting",
  connected: "connected",
  disconnected: "disconnected",
} as const;

/** Longest name of a missing item in the /readyz answer. */
export const MISSING_ITEM_MAX_LENGTH = 128;

/** Most missing items listed in the /readyz answer. */
export const MISSING_ITEMS_MAX = 32;

/** Longest explanation of a connection error. */
export const CONNECTION_ERROR_MAX_LENGTH = 512;

/** Response of the agent's GET /livez: the process responds. */
export const AgentLiveSchema = z.strictObject({
  status: z.literal(LiveStatus.ok),
});

/** Response of the agent's GET /readyz: 200 when ready, 503 with the names of what is missing. */
export const AgentReadySchema = z.strictObject({
  status: z.enum(ReadinessStatus),
  missing: z.array(z.string().max(MISSING_ITEM_MAX_LENGTH)).max(MISSING_ITEMS_MAX),
});

/** State of the agent's WebSocket to the core. */
export const ConnectionStateSchema = z.strictObject({
  state: z.enum(ConnectionStatus),
  /** When the connection entered this state (ISO 8601). */
  since: z.iso.datetime(),
  /** Why the last connection ended, if it ended badly. */
  lastError: z.string().max(CONNECTION_ERROR_MAX_LENGTH).optional(),
});

/** Response of the agent's GET /status, authenticated with the agent's core token. */
export const AgentStatusSchema = z.strictObject({
  agent: AgentNameSchema,
  agentVersion: z.string().min(1).max(VERSION_MAX_LENGTH),
  protocolVersion: z.number().int().positive(),
  instanceId: z.uuid(),
  startedAt: z.iso.datetime(),
  connection: ConnectionStateSchema,
});

export type AgentLive = z.infer<typeof AgentLiveSchema>;
export type AgentReady = z.infer<typeof AgentReadySchema>;
export type ConnectionState = z.infer<typeof ConnectionStateSchema>;
export type AgentStatus = z.infer<typeof AgentStatusSchema>;
