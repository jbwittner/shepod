import { QuotaListSchema } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentQuotas } from "../../../src/agents/agent-quotas.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, fakeConnection, InMemoryQuotaStore, storedQuota } from "../../helpers.ts";

const NOW = new Date("2026-12-27T12:00:00.000Z");
const OTHER_ACCOUNT = "b".repeat(64);

let store: InMemoryQuotaStore;
let registry: AgentRegistry;
let quotas: AgentQuotas;

/** A date this many minutes before now. */
function minutesAgo(minutes: number): Date {
  return new Date(NOW.getTime() - minutes * 60_000);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  store = new InMemoryQuotaStore();
  registry = new AgentRegistry(agentTokens({ one: "t1", two: "t2", three: "t3" }));
  quotas = new AgentQuotas(registry, store);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("AgentQuotas.list", () => {
  it("gives nothing when nothing was read", async () => {
    expect(await quotas.list()).toEqual([]);
  });

  it("groups the agents of one account, with the most recent reading of each window", async () => {
    store.quotas = [
      storedQuota({ agent: "two", minutes: 10_080, usedPercent: 18, readAt: minutesAgo(1) }),
      storedQuota({ agent: "two", usedPercent: 40, readAt: minutesAgo(10) }),
      storedQuota({ agent: "one", usedPercent: 42, readAt: minutesAgo(5), resetsAt: undefined }),
      storedQuota({ agent: "one", minutes: 10_080, usedPercent: 17, readAt: minutesAgo(5) }),
    ];
    const list = await quotas.list();

    expect(list).toEqual([
      {
        provider: "claude-code",
        agents: ["one", "two"],
        windows: [
          { minutes: 300, usedPercent: 42, readAt: minutesAgo(5).toISOString() },
          {
            minutes: 10_080,
            usedPercent: 18,
            resetsAt: "2026-12-27T15:00:00.000Z",
            readAt: minutesAgo(1).toISOString(),
          },
        ],
      },
    ]);
    expect(QuotaListSchema.safeParse({ quotas: list }).success).toBe(true);
  });

  it("keeps two accounts apart, sorted by provider then by agent", async () => {
    store.quotas = [
      storedQuota({ agent: "three", provider: "codex", readAt: NOW }),
      storedQuota({ agent: "two", account: OTHER_ACCOUNT, readAt: NOW }),
      storedQuota({ agent: "one", readAt: NOW }),
    ];

    expect((await quotas.list()).map(({ provider, agents }) => [provider, ...agents])).toEqual([
      ["claude-code", "one"],
      ["claude-code", "two"],
      ["codex", "three"],
    ]);
  });

  it("leaves out an agent without a token, one that changed its provider, and an old reading", async () => {
    registry.accept("two", fakeConnection("i1", { provider: "codex" }));
    store.quotas = [
      storedQuota({ agent: "removed", readAt: NOW }),
      storedQuota({ agent: "two", readAt: NOW }),
      storedQuota({ agent: "one", readAt: minutesAgo(7 * 24 * 60 + 1) }),
      storedQuota({ agent: "one", minutes: 10_080, readAt: minutesAgo(7 * 24 * 60 - 1) }),
    ];

    expect(await quotas.list()).toMatchObject([
      { agents: ["one"], windows: [{ minutes: 10_080 }] },
    ]);
  });

  it("rejects while the store fails", async () => {
    store.isFailing = true;

    await expect(quotas.list()).rejects.toMatchObject({ code: "ECONNREFUSED" });
  });
});
