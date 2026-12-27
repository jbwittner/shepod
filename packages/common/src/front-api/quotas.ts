import { z } from "zod";

import { AgentNameSchema } from "../agent-protocol/hello.ts";
import { AgentProviderSchema } from "../agent-protocol/provider.ts";
import { QUOTA_WINDOWS_MAX, QuotaWindowSchema } from "../agent-protocol/quotas.ts";
import { AGENT_LIST_MAX } from "./agents.ts";

/** What is used of one subscription, and the agents that share it. */
const AccountQuotaSchema = z.strictObject({
  provider: AgentProviderSchema,
  agents: z.array(AgentNameSchema).min(1).max(AGENT_LIST_MAX),
  windows: z
    .array(
      QuotaWindowSchema.extend({
        /** When the core received this figure (ISO 8601). */
        readAt: z.iso.datetime(),
      }),
    )
    .min(1)
    .max(QUOTA_WINDOWS_MAX),
});

/** Response of GET /api/quotas: the subscriptions whose use is known. */
export const QuotaListSchema = z.strictObject({
  quotas: z.array(AccountQuotaSchema).max(AGENT_LIST_MAX),
});

export type AccountQuota = z.infer<typeof AccountQuotaSchema>;
export type QuotaList = z.infer<typeof QuotaListSchema>;
