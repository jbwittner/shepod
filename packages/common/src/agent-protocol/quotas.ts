import { z } from "zod";

import { MessageType } from "./message-type.ts";
import { DigestSchema } from "./profile.ts";

/** Most windows in one reading of the quotas. */
export const QUOTA_WINDOWS_MAX = 8;

/** Longest window of a quota, in minutes: 366 days. */
export const QUOTA_WINDOW_MINUTES_MAX = 527_040;

/** The share of a quota that means all of it. */
const FULL_SHARE_PERCENT = 100;

/** How much of a subscription is used over one of its windows, such as five hours. */
export const QuotaWindowSchema = z.strictObject({
  /** The length of the window, which also names it. */
  minutes: z.number().int().min(1).max(QUOTA_WINDOW_MINUTES_MAX),
  usedPercent: z.number().min(0).max(FULL_SHARE_PERCENT),
  /** When the window starts again from zero (ISO 8601), if the provider says so. */
  resetsAt: z.iso.datetime().optional(),
});

/** An agent says how much of its subscription is used: some of its windows, or all of them. */
export const QuotaUpdateSchema = z.strictObject({
  type: z.literal(MessageType.quotaUpdate),
  /** A fingerprint of the subscription: the same for two agents that share it. Never logged nor shown. */
  account: DigestSchema,
  windows: z.array(QuotaWindowSchema).min(1).max(QUOTA_WINDOWS_MAX),
});

export type QuotaWindow = z.infer<typeof QuotaWindowSchema>;
export type QuotaUpdate = z.infer<typeof QuotaUpdateSchema>;

/** A reading of the quotas, as the drivers give it. */
export type QuotaReading = Omit<QuotaUpdate, "type">;
