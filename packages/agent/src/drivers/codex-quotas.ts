import type { QuotaWindow } from "@jbwittner/shepod-common";
import { z } from "zod";

import type { CodexClient } from "./codex-rpc.ts";
import { quotaWindow } from "./quota-window.ts";

/** The notification that says that the quotas changed. It may hold only a part of them. */
export const QUOTAS_UPDATED_METHOD = "account/rateLimits/updated";

/** The request that gives the quotas of the account. */
const QUOTAS_METHOD = "account/rateLimits/read";

/** The name of the general quota, among those that may be of one model only. */
const GENERAL_QUOTA = "codex";

/** What is read of a window; without a length, it could not be named. */
const CodexWindowSchema = z.object({
  usedPercent: z.number(),
  windowDurationMins: z.number(),
  resetsAt: z.number().nullish().catch(undefined),
});

/** The two windows of a quota, each of which is read apart. */
const CodexQuotaSchema = z.object({
  limitId: z.string().nullish().catch(undefined),
  primary: z.unknown().optional(),
  secondary: z.unknown().optional(),
});

/** The answer about the quotas. The identifier of the account that it holds is not read. */
const CodexQuotasSchema = z.object({
  rateLimits: CodexQuotaSchema,
  rateLimitsByLimitId: z.record(z.string(), z.unknown()).nullish().catch(undefined),
});

/**
 * Asks Codex for the windows of the general quota of its account; those that cannot be read are left
 * out. Rejects when Codex does not answer, or answers without quotas.
 */
export async function readCodexWindows(client: CodexClient): Promise<QuotaWindow[]> {
  const answer = CodexQuotasSchema.parse(
    await client.request(QUOTAS_METHOD, { excludeResetCreditDetails: true }),
  );
  const named = CodexQuotaSchema.safeParse(answer.rateLimitsByLimitId?.[GENERAL_QUOTA]);
  const quota = named.data ?? answer.rateLimits;
  const isGeneral = (quota.limitId ?? GENERAL_QUOTA) === GENERAL_QUOTA;
  let candidates: unknown[] = [];
  if (isGeneral) {
    candidates = [quota.primary, quota.secondary];
  }
  const windows: QuotaWindow[] = [];
  for (const each of candidates) {
    const usage = CodexWindowSchema.safeParse(each);
    if (usage.success) {
      const { usedPercent, windowDurationMins, resetsAt } = usage.data;
      const window = quotaWindow(windowDurationMins, usedPercent, resetsAt ?? undefined);
      if (window !== undefined) {
        windows.push(window);
      }
    }
  }
  return windows;
}
