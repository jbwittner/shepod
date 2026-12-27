import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { QuotaWindow } from "@jbwittner/shepod-common";
import { z } from "zod";

import { quotaWindow } from "./quota-window.ts";

/** The type of the messages that hold the quotas. */
export const CLAUDE_QUOTA_MESSAGE = "rate_limit_event";

/** The windows of the general quota, by the name that Claude Code gives them, and their lengths. */
const WINDOW_MINUTES: ReadonlyMap<string, number> = new Map([
  ["five_hour", 300],
  ["seven_day", 10_080],
]);

/** Claude Code gives a share from 0 to 1, or a little above. */
const PERCENT_PER_SHARE = 100;

/** A number, or undefined for anything else: one wrong field must not hide the others. */
const OptionalNumberSchema = z.number().optional().catch(undefined);

/** What is used of one window. */
const UsageSchema = z.looseObject({ utilization: z.number(), resetsAt: OptionalNumberSchema });

/** What Claude Code says of the quotas; the types of the SDK do not declare unifiedWindows. */
const QuotaMessageSchema = z.looseObject({
  type: z.literal(CLAUDE_QUOTA_MESSAGE),
  rate_limit_info: z.looseObject({
    rateLimitType: z.string().optional().catch(undefined),
    unifiedWindows: z.record(z.string(), z.unknown()).optional().catch(undefined),
  }),
});

/**
 * The windows of the general quota that this message gives; empty for another message, or for one that
 * cannot be read. Without both windows, the only one that the SDK documents is read.
 */
export function readClaudeWindows(message: SDKMessage): QuotaWindow[] {
  const windows: QuotaWindow[] = [];
  const parsed = QuotaMessageSchema.safeParse(message);
  if (parsed.success) {
    const info = parsed.data.rate_limit_info;
    const usages = info.unifiedWindows ?? { [info.rateLimitType ?? ""]: info };
    for (const [name, minutes] of WINDOW_MINUTES) {
      const usage = UsageSchema.safeParse(usages[name]);
      if (usage.success) {
        const { utilization, resetsAt } = usage.data;
        const window = quotaWindow(minutes, utilization * PERCENT_PER_SHARE, resetsAt);
        if (window !== undefined) {
          windows.push(window);
        }
      }
    }
  }
  return windows;
}
