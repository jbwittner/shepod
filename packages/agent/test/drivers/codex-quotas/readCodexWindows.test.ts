import type { QuotaWindow } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { readCodexWindows } from "../../../src/drivers/codex-quotas.ts";
import { codexQuotas, fakeAppServer, type FakeRequest, temporaryHome } from "../../helpers.ts";

const FIVE_HOURS = { usedPercent: 7, windowDurationMins: 300, resetsAt: null };
const WEEK = { usedPercent: 11, windowDurationMins: 10_080, resetsAt: null };

/** Reads the quotas of a Codex that answers so. */
async function read(answer: unknown): Promise<{ windows: QuotaWindow[]; requests: FakeRequest[] }> {
  const codex = fakeAppServer({ "account/rateLimits/read": () => answer });
  const { client } = await codex.startCodex(temporaryHome());
  const windows = await readCodexWindows(client);
  return { windows, requests: codex.requests };
}

describe("readCodexWindows", () => {
  it("reads both windows, and asks for no more than them", async () => {
    const { windows, requests } = await read(codexQuotas());

    expect(windows).toEqual([
      { minutes: 300, usedPercent: 7 },
      { minutes: 10_080, usedPercent: 11 },
    ]);
    expect(requests).toEqual([
      { method: "account/rateLimits/read", params: { excludeResetCreditDetails: true } },
    ]);
  });

  it("gives the reset time, in Unix seconds", async () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 3600;
    const { windows } = await read({ rateLimits: { primary: { ...FIVE_HOURS, resetsAt } } });

    expect(windows).toEqual([
      { minutes: 300, usedPercent: 7, resetsAt: new Date(resetsAt * 1000).toISOString() },
    ]);
  });

  it("names a window by its length, wherever it stands", async () => {
    const { windows } = await read({ rateLimits: { primary: WEEK, secondary: null } });

    expect(windows).toEqual([{ minutes: 10_080, usedPercent: 11 }]);
  });

  it("keeps the good window next to one without a length or that cannot be read", async () => {
    const primaries = [null, { ...FIVE_HOURS, windowDurationMins: null }, "none"];
    for (const primary of primaries) {
      const { windows } = await read({ rateLimits: { primary, secondary: WEEK } });
      expect(windows).toEqual([{ minutes: 10_080, usedPercent: 11 }]);
    }
  });

  it("prefers the general quota of Codex, by its name, and never takes that of one model", async () => {
    const other = { primary: { ...FIVE_HOURS, usedPercent: 99 } };
    const named = await read({
      rateLimits: other,
      rateLimitsByLimitId: { other, codex: { primary: FIVE_HOURS } },
    });
    const unnamed = await read({
      rateLimits: { primary: FIVE_HOURS },
      rateLimitsByLimitId: { other },
    });

    expect(named.windows).toEqual([{ minutes: 300, usedPercent: 7 }]);
    expect(unnamed.windows).toEqual([{ minutes: 300, usedPercent: 7 }]);
  });

  it("gives nothing when the only quota is that of one model", async () => {
    const { windows } = await read({
      rateLimits: { limitId: "codex_other", primary: FIVE_HOURS },
      rateLimitsByLimitId: { codex_other: { primary: FIVE_HOURS } },
    });

    expect(windows).toEqual([]);
  });

  it("rejects an answer without quotas", async () => {
    await expect(read({})).rejects.toThrow();
  });
});
