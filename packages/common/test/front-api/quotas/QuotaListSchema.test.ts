import { describe, expect, it } from "vitest";

import { type AccountQuota, type QuotaList, QuotaListSchema } from "../../../src/index.ts";

const quota: AccountQuota = {
  provider: "claude-code",
  agents: ["claude-mission", "claude-perso"],
  windows: [
    {
      minutes: 300,
      usedPercent: 42,
      resetsAt: "2026-12-27T15:00:00.000Z",
      readAt: "2026-12-27T12:59:05.417Z",
    },
    { minutes: 10_080, usedPercent: 18, readAt: "2026-12-27T12:59:05.417Z" },
  ],
};

/** Tells whether the schema accepts the valid account with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return QuotaListSchema.safeParse({ quotas: [{ ...quota, ...changes }] }).success;
}

describe("QuotaListSchema", () => {
  it("accepts an empty list", () => {
    expect(QuotaListSchema.parse({ quotas: [] })).toEqual({ quotas: [] });
  });

  it("accepts an account with its agents and its windows", () => {
    const list: QuotaList = { quotas: [quota] };

    expect(QuotaListSchema.parse(list)).toEqual(list);
  });

  it("refuses the fingerprint of the account, which is never given to the front end", () => {
    expect(isAccepted({ account: "a".repeat(64) })).toBe(false);
  });

  it("requires an agent, a window, and when the window was read", () => {
    expect(isAccepted({ agents: [] })).toBe(false);
    expect(isAccepted({ windows: [] })).toBe(false);
    expect(isAccepted({ windows: [{ minutes: 300, usedPercent: 42 }] })).toBe(false);
  });
});
