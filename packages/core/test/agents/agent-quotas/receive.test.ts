import type { QuotaUpdate } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentQuotas } from "../../../src/agents/agent-quotas.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, fakeConnection, InMemoryQuotaStore, storedQuota } from "../../helpers.ts";

const NOW = new Date("2026-12-27T12:00:00.000Z");
const ACCOUNT = "a".repeat(64);

const store = new InMemoryQuotaStore();
const quotas = new AgentQuotas(new AgentRegistry(agentTokens({ demo: "token-demo" })), store);

/** A reading of the five hours, used this much. */
function updateOf(usedPercent: number): QuotaUpdate {
  const window = { minutes: 300, usedPercent, resetsAt: "2026-12-27T15:00:00.000Z" };
  return { type: "quota_update", account: ACCOUNT, windows: [window] };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  store.quotas = [];
  store.isFailing = false;
  store.gate = Promise.resolve();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AgentQuotas.receive", () => {
  it("stores the reading with the date of the core and the provider of the connection", async () => {
    await quotas.receive("demo", fakeConnection("i1", { provider: "codex" }), updateOf(42));

    expect(store.quotas).toEqual([storedQuota({ provider: "codex", readAt: NOW })]);
  });

  it("keeps the last of two windows of the same length", async () => {
    const update = updateOf(42);
    const windows = [...update.windows, { minutes: 300, usedPercent: 43 }];
    await quotas.receive("demo", fakeConnection("i1"), { ...update, windows });

    expect(store.quotas).toEqual([
      storedQuota({ usedPercent: 43, resetsAt: undefined, readAt: NOW }),
    ]);
  });

  it("ignores an agent that named no provider", async () => {
    await quotas.receive("demo", fakeConnection("i1", { provider: undefined }), updateOf(42));

    expect(store.quotas).toEqual([]);
  });

  it("stores the readings of an agent in their order, even when the first write is slow", async () => {
    const connection = fakeConnection("i1");
    const slow = Promise.withResolvers<undefined>();
    store.gate = slow.promise;
    const first = quotas.receive("demo", connection, updateOf(42));
    // Lets the first write begin.
    await vi.advanceTimersByTimeAsync(1);
    store.gate = Promise.resolve();
    const second = quotas.receive("demo", connection, updateOf(43));
    await vi.advanceTimersByTimeAsync(1);
    slow.resolve(undefined);
    await Promise.all([first, second]);

    expect(store.quotas).toMatchObject([{ usedPercent: 43 }]);
  });

  it("logs a failure by its code, without the account, then stores the next reading", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const connection = fakeConnection("i1");
    store.isFailing = true;
    await quotas.receive("demo", connection, updateOf(42));
    store.isFailing = false;
    await quotas.receive("demo", connection, updateOf(43));

    expect(store.quotas).toMatchObject([{ usedPercent: 43 }]);
    expect(output).toHaveBeenCalledOnce();
    expect(output.mock.calls[0]?.[0]).toContain("ECONNREFUSED");
    expect(output.mock.calls[0]?.[0]).not.toContain(ACCOUNT);
  });
});
