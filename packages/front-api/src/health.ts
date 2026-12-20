import { z } from "zod";

/** Response of the core's GET /livez: the process responds. */
export const LiveSchema = z.strictObject({
  status: z.literal("ok"),
});

/** Response of the core's GET /readyz: 200 when ready, 503 while shutting down. */
export const ReadySchema = z.strictObject({
  status: z.enum(["ready", "shutting_down"]),
});

export type Live = z.infer<typeof LiveSchema>;
export type Ready = z.infer<typeof ReadySchema>;
