import { QuotaListSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import { AgentRegistry } from "../../src/agents/registry.ts";
import {
  agentTokens,
  InMemoryQuotaStore,
  type RunningCore,
  signIn,
  startCore,
  storedQuota,
} from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

/** Starts a core that knows the agent "demo", on this store. */
async function startOn(quotaStore: InMemoryQuotaStore): Promise<RunningCore> {
  const registry = new AgentRegistry(agentTokens({ demo: "token-demo" }));
  core = await startCore({ registry, quotaStore });
  return core;
}

describe("GET /api/quotas", () => {
  it("refuses a request without a session", async () => {
    const { url } = await startOn(new InMemoryQuotaStore());

    expect((await fetch(`${url}/api/quotas`)).status).toBe(401);
  });

  it("gives an empty list, then what was read, without the fingerprint of the account", async () => {
    const quotaStore = new InMemoryQuotaStore();
    const running = await startOn(quotaStore);
    const headers = await signIn(running);
    const empty = await fetch(`${running.url}/api/quotas`, { headers });
    expect(await empty.json()).toEqual({ quotas: [] });

    const quota = storedQuota({ readAt: new Date() });
    quotaStore.quotas = [quota];
    const response = await fetch(`${running.url}/api/quotas`, { headers });
    const text = await response.text();

    expect(QuotaListSchema.parse(JSON.parse(text))).toMatchObject({
      quotas: [{ provider: "claude-code", agents: ["demo"], windows: [{ usedPercent: 42 }] }],
    });
    expect(text).not.toContain(quota.account);
  });

  it("answers 503 while the store fails", async () => {
    const quotaStore = new InMemoryQuotaStore();
    const running = await startOn(quotaStore);
    const headers = await signIn(running);
    quotaStore.isFailing = true;

    expect((await fetch(`${running.url}/api/quotas`, { headers })).status).toBe(503);
  });
});
