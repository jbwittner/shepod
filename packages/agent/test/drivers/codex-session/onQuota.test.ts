import type * as Fs from "node:fs";

import type { QuotaReading } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  benchSession,
  CHATGPT_ACCOUNT,
  codexQuotas,
  enterTurn,
  type SessionBench,
  type SessionBenchOptions,
  settle,
} from "../../helpers.ts";

// Only the regular looks see a change of the login: the events of the system come when they want.
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  return { ...fs, watch: () => ({ on: vi.fn(), close: vi.fn() }) };
});

const READ_METHOD = "account/rateLimits/read";
const UPDATED_METHOD = "account/rateLimits/updated";

/** Longer than the time between two looks at the login. */
const LOOK_MS = 31_000;
const MINUTE_MS = 60_000;

/** A session, with the readings that it gave. */
type QuotaBench = SessionBench & {
  readings: QuotaReading[];
  /** How many times Codex was asked for its quotas. */
  askedCount(): number;
};

/** Prepares a session that is not started, and whose readings are kept. */
function benchQuotas(options: SessionBenchOptions = {}, isSent = (): boolean => true): QuotaBench {
  const readings: QuotaReading[] = [];
  const bench = benchSession({
    ...options,
    onQuota: (reading) => {
      readings.push(reading);
      return isSent();
    },
  });
  const askedCount = (): number =>
    bench.codex.requests.filter(({ method }) => method === READ_METHOD).length;
  return { ...bench, readings, askedCount };
}

/** Tells whether this request for the account asks for a renewal of the login. */
function isRenewal(params: unknown): boolean {
  return (params as { refreshToken?: boolean }).refreshToken === true;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("CodexSession.onQuota", () => {
  it("receives a reading once the account is confirmed, and not before", async () => {
    const account = Promise.withResolvers<unknown>();
    const { session, readings, askedCount } = benchQuotas({
      answers: { "account/read": () => account.promise },
    });
    session.start();
    await settle();
    expect(askedCount()).toBe(0);
    account.resolve({ account: { type: "chatgpt" } });
    await settle();
    expect(readings).toEqual([
      {
        account: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
        windows: [
          { minutes: 300, usedPercent: 7 },
          { minutes: 10_080, usedPercent: 11 },
        ],
      },
    ]);
  });

  it("names the same account for two logins of one workspace, and another for another one", async () => {
    const { session, readings, writeLogin } = benchQuotas();
    session.start();
    await settle();
    writeLogin("second");
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    writeLogin("third", undefined, "another workspace");
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    const [first, second, third] = readings.map(({ account }) => account);
    expect(readings).toHaveLength(3);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it("asks nothing for a login that names no workspace", async () => {
    const { session, writeLogin, askedCount } = benchQuotas({ hasNoLogin: true });
    writeLogin("first", undefined, null);
    session.start();
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    expect(askedCount()).toBe(0);
  });

  it("asks nothing with a token that ends soon, which Codex would renew by itself", async () => {
    const { session, codex, renewalCount, askedCount, writeLogin } = benchQuotas({
      lifeMs: 4 * MINUTE_MS,
      answers: {
        "account/read": (params) => {
          if (isRenewal(params)) {
            throw new Error("the server is away");
          }
          return CHATGPT_ACCOUNT;
        },
      },
    });
    session.start();
    await vi.advanceTimersByTimeAsync(3 * MINUTE_MS);
    expect(renewalCount()).toBe(1);
    expect(askedCount()).toBe(0);
    codex.answer("account/read", () => CHATGPT_ACCOUNT);
    writeLogin("second");
    await vi.advanceTimersByTimeAsync(MINUTE_MS + LOOK_MS);
    expect(askedCount()).toBe(1);
  });

  it("asks nothing with a token that does not say when it ends", async () => {
    const { session, askedCount } = benchQuotas({ lifeMs: Number.NaN });
    session.start();
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    expect(session.missing()).toEqual([]);
    expect(askedCount()).toBe(0);
  });

  it("waits 5 minutes after an answer that holds no window, like after any other", async () => {
    const { session, readings, askedCount } = benchQuotas({
      answers: { [READ_METHOD]: () => ({ rateLimits: { primary: null, secondary: null } }) },
    });
    session.start();
    await vi.advanceTimersByTimeAsync(4 * MINUTE_MS);
    expect(askedCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(MINUTE_MS + LOOK_MS);
    expect(askedCount()).toBe(2);
    expect(readings).toEqual([]);
  });

  it("asks nothing during a renewal, then reads", async () => {
    const renewal = Promise.withResolvers<unknown>();
    const { session, renewalCount, askedCount, writeLogin } = benchQuotas({
      lifeMs: 20 * MINUTE_MS,
      answers: {
        "account/read": (params) => {
          let answer: unknown = CHATGPT_ACCOUNT;
          if (isRenewal(params)) {
            answer = renewal.promise;
          }
          return answer;
        },
      },
    });
    session.start();
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(renewalCount()).toBe(1);
    expect(askedCount()).toBe(0);
    writeLogin("renewed");
    renewal.resolve(CHATGPT_ACCOUNT);
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(askedCount()).toBe(1);
  });

  it("reads again after 5 minutes", async () => {
    const { session, askedCount } = benchQuotas();
    session.start();
    await vi.advanceTimersByTimeAsync(4 * MINUTE_MS);
    expect(askedCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(MINUTE_MS + LOOK_MS);
    expect(askedCount()).toBe(2);
  });

  it("reads again once, a minute after the last time, when Codex says several times that they changed", async () => {
    const { session, codex, askedCount } = benchQuotas();
    session.start();
    await settle();
    for (let count = 0; count < 3; count += 1) {
      codex.notify(UPDATED_METHOD, { rateLimits: {} });
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(askedCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(LOOK_MS + 5_000);
    expect(askedCount()).toBe(2);
    await vi.advanceTimersByTimeAsync(3 * MINUTE_MS);
    expect(askedCount()).toBe(2);
  });

  it("reads again a minute later what could not be sent, until it is", async () => {
    let isConnected = false;
    const { session, readings } = benchQuotas({}, () => isConnected);
    session.start();
    await settle();
    expect(readings).toHaveLength(1);
    isConnected = true;
    await vi.advanceTimersByTimeAsync(MINUTE_MS + LOOK_MS);
    expect(readings).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3 * MINUTE_MS);
    expect(readings).toHaveLength(2);
  });

  it("holds no turn when Codex refuses, says it once without its words, and reads again later", async () => {
    const { session, codex, readings, lines } = benchQuotas({
      answers: {
        [READ_METHOD]: () => {
          throw new Error("private words");
        },
      },
    });
    session.start();
    await settle();
    const turn = enterTurn(session);
    await settle();
    expect(turn.value).toBeDefined();
    await vi.advanceTimersByTimeAsync(3 * MINUTE_MS);
    expect(readings).toEqual([]);
    expect(session.missing()).toEqual([]);
    const said = lines().filter((line) => line.includes("quotas"));
    expect(said).toHaveLength(1);
    expect(lines().join()).not.toContain("private words");
    codex.answer(READ_METHOD, codexQuotas);
    await vi.advanceTimersByTimeAsync(MINUTE_MS + LOOK_MS);
    expect(readings).toHaveLength(1);
  });

  it("holds no turn while the answer is awaited", async () => {
    const { session } = benchQuotas({ answers: { [READ_METHOD]: () => new Promise(() => {}) } });
    session.start();
    await settle();
    const turn = enterTurn(session);
    await settle();
    expect(turn.value).toBeDefined();
  });

  it("drops the answer about a login that was replaced meanwhile", async () => {
    const answer = Promise.withResolvers<unknown>();
    const { session, readings, writeLogin } = benchQuotas({
      answers: { [READ_METHOD]: () => answer.promise },
    });
    session.start();
    await settle();
    // The turn keeps the former Codex.
    enterTurn(session);
    await settle();
    writeLogin("second", undefined, "another workspace");
    answer.resolve(codexQuotas());
    await settle();
    expect(readings).toEqual([]);
  });

  it("asks nothing any more once the session closes", async () => {
    const { session, askedCount } = benchQuotas();
    session.start();
    await settle();
    await session.close();
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    expect(askedCount()).toBe(1);
  });
});
