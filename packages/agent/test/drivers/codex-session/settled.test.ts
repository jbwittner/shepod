import type * as Fs from "node:fs";
import { chmodSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  benchSession,
  CHATGPT_ACCOUNT,
  enterTurn,
  outcomeOf,
  type SessionBench,
  settle,
} from "../../helpers.ts";

// Only the regular looks see a change of the login: the events of the system come when they want.
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  return { ...fs, watch: () => ({ on: vi.fn(), close: vi.fn() }) };
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const MINUTE_MS = 60_000;

/** A started session with a turn, whose renewals wait for the test. */
async function benchWithTurn(
  lifeMs: number,
): Promise<{ bench: SessionBench; renewal: PromiseWithResolvers<unknown> }> {
  const renewal = Promise.withResolvers<unknown>();
  const bench = benchSession({ lifeMs });
  bench.codex.answer("account/read", (params) => {
    let result: unknown = CHATGPT_ACCOUNT;
    if ((params as { refreshToken: boolean }).refreshToken) {
      result = renewal.promise;
    }
    return result;
  });
  bench.session.start();
  await settle();
  enterTurn(bench.session);
  await settle();
  return { bench, renewal };
}

describe("CodexSession.settled", () => {
  it("resolves at once far from the expiry, or without Codex", async () => {
    const { bench } = await benchWithTurn(20 * MINUTE_MS + 600 * MINUTE_MS);
    expect(await outcomeAfterSettle(bench)).toHaveProperty("value");
    expect(bench.renewalCount()).toBe(0);
    expect(await outcomeAfterSettle(benchSession())).toHaveProperty("value");
  });

  it("waits for a renewal in progress", async () => {
    const { bench, renewal } = await benchWithTurn(40 * MINUTE_MS);
    await vi.advanceTimersByTimeAsync(30.5 * MINUTE_MS);
    expect(bench.renewalCount()).toBe(1);
    const settled = await outcomeAfterSettle(bench);
    expect(settled).toEqual({});
    renewal.resolve(CHATGPT_ACCOUNT);
    await settle();
    expect(settled).toHaveProperty("value");
    expect(bench.renewalCount()).toBe(1);
  });

  it("asks for the renewal itself with less than 5 minutes left, and shares it", async () => {
    const { bench } = await benchWithTurn(600 * MINUTE_MS);
    vi.setSystemTime(Date.now() + 596 * MINUTE_MS);
    const first = await outcomeAfterSettle(bench);
    const second = await outcomeAfterSettle(bench);
    expect(bench.renewalCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(49_000);
    expect([first, second]).toEqual([{}, {}]);
    // The 50 s of the renewal, and 1 s to know whether Codex ended.
    await vi.advanceTimersByTimeAsync(2_000);
    expect(first).toHaveProperty("value");
    expect(second).toHaveProperty("value");
  });

  it("asks nothing when the renewal could not be written", async () => {
    const { bench } = await benchWithTurn(600 * MINUTE_MS);
    vi.setSystemTime(Date.now() + 596 * MINUTE_MS);
    chmodSync(join(bench.home, ".codex"), 0o500);
    expect(await outcomeAfterSettle(bench)).toHaveProperty("value");
    expect(bench.renewalCount()).toBe(0);
  });

  it("asks nothing for a former login, whose tokens would replace the new ones", async () => {
    const { bench } = await benchWithTurn(600 * MINUTE_MS);
    bench.writeLogin("second", 2 * MINUTE_MS);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await outcomeAfterSettle(bench)).toHaveProperty("value");
    expect(bench.renewalCount()).toBe(0);
  });

  it("asks nothing for a former login, even before the change was seen, then restarts", async () => {
    const { bench } = await benchWithTurn(600 * MINUTE_MS);
    vi.setSystemTime(Date.now() + 596 * MINUTE_MS);
    bench.writeLogin("second");
    expect(await outcomeAfterSettle(bench)).toHaveProperty("value");
    expect(bench.renewalCount()).toBe(0);
    const held = enterTurn(bench.session);
    await settle();
    expect(held).toEqual({});
  });

  it("asks nothing for a login made during the first check of a start", async () => {
    const bench = benchSession({
      lifeMs: 4 * MINUTE_MS,
      answers: { "account/read": () => new Promise(() => {}) },
    });
    bench.session.start();
    await settle();
    bench.writeLogin("second", 2 * MINUTE_MS);
    expect(await outcomeAfterSettle(bench)).toHaveProperty("value");
    expect(bench.renewalCount()).toBe(0);
  });

  it("does not renew again a token that was just renewed, however short", async () => {
    const bench = benchSession({ lifeMs: 4 * MINUTE_MS });
    bench.codex.answer("account/read", (params) => {
      if ((params as { refreshToken: boolean }).refreshToken) {
        bench.writeLogin("renewed", 4 * MINUTE_MS);
      }
      return CHATGPT_ACCOUNT;
    });
    bench.session.start();
    await settle();
    expect(bench.renewalCount()).toBe(1);
    expect(await outcomeAfterSettle(bench)).toHaveProperty("value");
    expect(bench.renewalCount()).toBe(1);
  });

  it("asks again after a renewal that failed, since Codex may be trying by itself", async () => {
    const bench = benchSession({ lifeMs: 4 * MINUTE_MS });
    bench.session.start();
    await settle();
    expect(bench.renewalCount()).toBe(1);
    await outcomeAfterSettle(bench);
    expect(bench.renewalCount()).toBe(2);
  });
});

/** What settled() became once everything that waits for no delay happened. */
async function outcomeAfterSettle({ session }: SessionBench): Promise<{ value?: unknown }> {
  const outcome = outcomeOf(session.settled());
  await settle();
  return outcome;
}
