import { z } from "zod";

/** Value of the core's /livez answer. */
export const LiveStatus = { ok: "ok" } as const;

/** Values of the core's /readyz answer. */
export const ReadyStatus = {
  ready: "ready",
  shuttingDown: "shutting_down",
  databaseUnavailable: "database_unavailable",
} as const;

/** Response of the core's GET /livez: the process responds. */
export const LiveSchema = z.strictObject({
  status: z.literal(LiveStatus.ok),
});

/** Response of the core's GET /readyz: 200 when ready, 503 while shutting down or without Postgres. */
export const ReadySchema = z.strictObject({
  status: z.enum(ReadyStatus),
});

export type Live = z.infer<typeof LiveSchema>;
export type Ready = z.infer<typeof ReadySchema>;
