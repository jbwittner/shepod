import type * as Fs from "node:fs";
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiskLock } from "../../../src/config/disk-lock.ts";
import {
  benchSession,
  CHATGPT_ACCOUNT,
  enterTurn,
  leaksOf,
  settle,
  writeCodexLogin,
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

/** Longer than the 5 s between two looks at the login, and than the 30 s between two looks at the clock. */
const LOOK_MS = 31_000;

describe("CodexSession.start", () => {
  it("touches nothing of Codex before it holds the lock, then becomes ready by itself", async () => {
    const { home, codex, session } = benchSession({ hasNoLogin: true });
    const other = new DiskLock(home);
    expect(other.tryLock()).toBe(true);
    session.start();
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    expect(existsSync(join(home, ".codex"))).toBe(false);
    expect(codex.starts).toHaveLength(0);
    other.release();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(codex.starts).toHaveLength(1);
    expect(session.missing()).toEqual([
      'ChatGPT login: run "codex login --device-auth" in this agent',
    ]);
  });

  it("starts Codex in the home, and asks for the account without a renewal", async () => {
    const { home, codex, session } = benchSession();
    session.start();
    session.start();
    await settle();
    expect(codex.starts.map((start) => start.home)).toEqual([home]);
    expect(codex.requests[0]).toEqual({
      method: "account/read",
      params: { refreshToken: false },
    });
  });

  it("asks again by itself for an account that could not be checked", async () => {
    const { codex, session, lines } = benchSession({
      answers: {
        "account/read": () => {
          throw new Error("no network");
        },
      },
    });
    session.start();
    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
    const checks = lines().filter((line) => line.includes("could not be checked"));
    expect(checks).toHaveLength(1);
    expect(checks[0]).not.toContain("no network");
    codex.answer("account/read", () => CHATGPT_ACCOUNT);
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(codex.starts).toHaveLength(1);
    expect(lines().filter((line) => line.includes("account is confirmed"))).toHaveLength(1);
  });

  it("starts Codex again when it ends, less and less often", async () => {
    const { codex, session } = benchSession({
      answers: {
        initialize: () => {
          throw new Error("not today");
        },
      },
    });
    session.start();
    await vi.advanceTimersByTimeAsync(3_500);
    // At once, then after 1 and 2 seconds.
    expect(codex.starts).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    const before = codex.starts.length;
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
    expect(codex.starts.length - before).toBe(20);
  });

  it("tries again when the folder of Codex cannot be created", async () => {
    const { home, codex, session, writeLogin } = benchSession({ hasNoLogin: true });
    writeFileSync(join(home, ".codex"), "");
    session.start();
    await settle();
    expect(codex.starts).toHaveLength(0);
    rmSync(join(home, ".codex"));
    writeLogin("first");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(codex.starts).toHaveLength(1);
    expect(session.missing()).toEqual([]);
  });

  describe("with a login that changes", () => {
    it("restarts Codex at once when no turn runs", async () => {
      const { codex, session, writeLogin, lines } = benchSession();
      session.start();
      await settle();
      writeLogin("second");
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect(codex.starts.map((start) => start.isRunning())).toEqual([false, true]);
      // Not "a new login": Codex may have renewed it by itself.
      expect(lines().join("\n")).toContain(
        "the ChatGPT login changed: codex restarts once no turn runs",
      );
    });

    it("does not restart for a file half-written, nor for the same tokens in another file", async () => {
      const { home, codex, session } = benchSession();
      const file = readFileSync(join(home, ".codex", "auth.json"), "utf8");
      session.start();
      await settle();
      writeCodexLogin(home, '{"tokens":');
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect(session.missing()).toEqual([]);
      writeCodexLogin(home, `${file}\n`);
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect(codex.starts).toHaveLength(1);
    });

    it("takes for its own the renewal that Codex makes at its start, however short the token", async () => {
      const bench = benchSession({ lifeMs: -MINUTE_MS });
      bench.codex.answer("initialize", () => {
        bench.writeLogin(`renewed ${String(bench.codex.starts.length)}`, 4 * MINUTE_MS);
        return {};
      });
      bench.session.start();
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect(bench.codex.starts).toHaveLength(1);
    });

    it("restarts for a login made while Codex starts and refuses the former one", async () => {
      const bench = benchSession({ lifeMs: -MINUTE_MS });
      bench.codex.answer("account/read", () => {
        let answer: unknown = CHATGPT_ACCOUNT;
        if (bench.codex.starts.length === 1) {
          bench.writeLogin("second");
          answer = { account: null };
        }
        return answer;
      });
      bench.session.start();
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect(bench.codex.starts).toHaveLength(2);
      expect(bench.session.missing()).toEqual([]);
    });
  });

  describe("near the expiry", () => {
    it("renews 30 minutes before when no turn runs, without a restart", async () => {
      const bench = benchSession({ lifeMs: 60 * MINUTE_MS });
      bench.codex.answer("account/read", (params) => {
        if ((params as { refreshToken: boolean }).refreshToken) {
          bench.writeLogin("renewed");
        }
        return CHATGPT_ACCOUNT;
      });
      bench.session.start();
      await vi.advanceTimersByTimeAsync(29 * MINUTE_MS);
      expect(bench.renewalCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(2 * MINUTE_MS);
      expect(bench.renewalCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(60 * MINUTE_MS);
      expect(bench.renewalCount()).toBe(1);
      expect(bench.codex.starts).toHaveLength(1);
      expect(readdirSync(join(bench.home, ".codex"))).toEqual(["auth.json"]);
    });

    it("waits for the end of a turn, or for the last 10 minutes", async () => {
      const bench = benchSession({ lifeMs: 60 * MINUTE_MS });
      bench.session.start();
      await settle();
      const turn = enterTurn(bench.session);
      await vi.advanceTimersByTimeAsync(49 * MINUTE_MS);
      expect(turn.value).toBeDefined();
      expect(bench.renewalCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(2 * MINUTE_MS);
      expect(bench.renewalCount()).toBe(1);
    });

    it("renews as soon as the last turn leaves", async () => {
      const bench = benchSession({ lifeMs: 60 * MINUTE_MS });
      bench.session.start();
      await settle();
      const turn = enterTurn(bench.session);
      await vi.advanceTimersByTimeAsync(40 * MINUTE_MS);
      turn.value?.leave();
      await settle();
      expect(bench.renewalCount()).toBe(1);
    });

    it("lets Codex renew an expired token at its start before it asks for it", async () => {
      const answer = Promise.withResolvers<unknown>();
      const bench = benchSession({ lifeMs: -MINUTE_MS });
      bench.codex.answer("account/read", () => answer.promise);
      bench.session.start();
      await settle();
      const turn = enterTurn(bench.session);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(bench.renewalCount()).toBe(0);
      bench.writeLogin("renewed");
      answer.resolve(CHATGPT_ACCOUNT);
      await settle();
      expect(turn.value).toBeDefined();
      expect(bench.renewalCount()).toBe(0);
      expect(bench.codex.starts).toHaveLength(1);
    });

    it("sees a clock that jumped", async () => {
      const bench = benchSession({ lifeMs: 600 * MINUTE_MS });
      bench.session.start();
      await settle();
      vi.setSystemTime(Date.now() + 590 * MINUTE_MS);
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect(bench.renewalCount()).toBe(1);
    });

    it("does not ask when nothing can be written, and logs it once", async () => {
      const bench = benchSession({ lifeMs: 20 * MINUTE_MS });
      const folder = join(bench.home, ".codex");
      chmodSync(folder, 0o500);
      bench.session.start();
      await vi.advanceTimersByTimeAsync(15 * MINUTE_MS);
      expect(bench.renewalCount()).toBe(0);
      const errors = bench.lines().filter((line) => line.includes('"level":"error"'));
      expect(errors).toHaveLength(1);
      chmodSync(folder, 0o700);
      await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);
      expect(bench.renewalCount()).toBe(1);
    });

    it("asks again after 10 minutes when the file did not change, and logs it", async () => {
      const bench = benchSession({ lifeMs: 25 * MINUTE_MS });
      bench.session.start();
      await vi.advanceTimersByTimeAsync(9 * MINUTE_MS);
      expect(bench.renewalCount()).toBe(1);
      expect(bench.lines().filter((line) => line.includes("did not change"))).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(2 * MINUTE_MS);
      expect(bench.renewalCount()).toBe(2);
    });

    it("renews a token that lives less than 30 minutes every 10 minutes at most", async () => {
      const bench = benchSession({ lifeMs: 20 * MINUTE_MS });
      bench.codex.answer("account/read", (params) => {
        if ((params as { refreshToken: boolean }).refreshToken) {
          bench.writeLogin(`renewed ${String(bench.renewalCount())}`, 20 * MINUTE_MS);
        }
        return CHATGPT_ACCOUNT;
      });
      bench.session.start();
      await vi.advanceTimersByTimeAsync(35 * MINUTE_MS);
      expect(bench.renewalCount()).toBe(4);
      expect(bench.codex.starts).toHaveLength(1);
    });

    it("restarts for a login made during a renewal that fails", async () => {
      const bench = benchSession({ lifeMs: 20 * MINUTE_MS });
      bench.codex.answer("account/read", (params) => {
        if ((params as { refreshToken: boolean }).refreshToken) {
          bench.writeLogin("second");
          throw new Error("refused");
        }
        return CHATGPT_ACCOUNT;
      });
      bench.session.start();
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect(bench.codex.starts).toHaveLength(2);
    });

    it("restarts for a login made during a renewal that works", async () => {
      const renewal = Promise.withResolvers<unknown>();
      const bench = benchSession({ lifeMs: 20 * MINUTE_MS });
      bench.codex.answer("account/read", (params) => {
        let answer: unknown = CHATGPT_ACCOUNT;
        if ((params as { refreshToken: boolean }).refreshToken) {
          bench.writeLogin("renewed");
          answer = renewal.promise;
        }
        return answer;
      });
      bench.session.start();
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      bench.writeLogin("second");
      await vi.advanceTimersByTimeAsync(6_000);
      expect(bench.codex.starts).toHaveLength(1);
      renewal.resolve(CHATGPT_ACCOUNT);
      await settle();
      expect(bench.codex.starts).toHaveLength(2);
    });

    it("does not wait longer for the next renewal when the clock went back", async () => {
      const bench = benchSession({ lifeMs: 20 * MINUTE_MS });
      bench.session.start();
      await settle();
      expect(bench.renewalCount()).toBe(1);
      vi.setSystemTime(Date.now() - 5 * MINUTE_MS);
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect(bench.renewalCount()).toBe(2);
    });

    it("restarts, and renews nothing, when a new login is seen only as the last turn leaves", async () => {
      const bench = benchSession({ lifeMs: 20 * MINUTE_MS });
      bench.session.start();
      const turn = enterTurn(bench.session);
      await settle();
      expect(turn.value).toBeDefined();
      const former = bench.renewalCount();
      vi.setSystemTime(Date.now() + 10.5 * MINUTE_MS - 1);
      bench.writeLogin("second");
      turn.value?.leave();
      await settle();
      expect(bench.renewalCount()).toBe(former);
      expect(bench.codex.starts).toHaveLength(2);
    });

    it.each([
      { change: "in the same workspace", workspace: undefined, starts: 1 },
      { change: "in another workspace", workspace: "another-workspace", starts: 2 },
      { change: "without a workspace", workspace: null, starts: 2 },
    ])("during a renewal, a login $change gives $starts start(s)", async (change) => {
      const bench = benchSession({ lifeMs: 20 * MINUTE_MS });
      bench.codex.answer("account/read", (params) => {
        if ((params as { refreshToken: boolean }).refreshToken) {
          bench.writeLogin("second", undefined, change.workspace);
        }
        return CHATGPT_ACCOUNT;
      });
      bench.session.start();
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect(bench.renewalCount()).toBe(1);
      expect(bench.codex.starts).toHaveLength(change.starts);
      const renewed = bench.lines().filter((line) => line.includes("login was renewed"));
      expect(renewed).toHaveLength(2 - change.starts);
      expect(bench.lines().join("\n")).not.toContain("another-workspace");
    });

    it.each(["another-workspace", null])(
      "restarts for a login of workspace %j made while Codex starts with a short token",
      async (workspace) => {
        const bench = benchSession({ lifeMs: MINUTE_MS });
        bench.codex.answer("initialize", () => {
          if (bench.codex.starts.length === 1) {
            bench.writeLogin("second", undefined, workspace);
          }
          return {};
        });
        bench.session.start();
        await vi.advanceTimersByTimeAsync(LOOK_MS);
        expect(bench.codex.starts).toHaveLength(2);
      },
    );

    it.each([
      { workspace: undefined, starts: 1 },
      { workspace: "another-workspace", starts: 2 },
    ])(
      "renews nothing for a login of workspace $workspace that a refused first check hides",
      async ({ workspace, starts }) => {
        const bench = benchSession({ lifeMs: MINUTE_MS });
        bench.codex.answer("account/read", () => {
          bench.codex.answer("account/read", () => CHATGPT_ACCOUNT);
          // Short too: its own expiry must not bring the renewal back.
          bench.writeLogin("second", 20 * MINUTE_MS, workspace);
          throw new Error("refused");
        });
        bench.session.start();
        await settle();
        const [first] = bench.codex.starts;
        expect(first?.requests.map(({ params }) => params)).toEqual([{ refreshToken: false }]);
        await vi.advanceTimersByTimeAsync(LOOK_MS);
        expect(bench.codex.starts).toHaveLength(starts);
      },
    );

    it("does not restart in a loop with a clock ahead and no workspace, and lets turns enter", async () => {
      const bench = benchSession({ hasNoLogin: true });
      bench.writeLogin("first", -56 * MINUTE_MS, null);
      bench.codex.answer("initialize", () => {
        const { length } = bench.codex.starts;
        // Bounded, so that a loop ends the test instead of hanging it.
        if (length < 50) {
          bench.writeLogin(`renewed ${String(length)}`, -55 * MINUTE_MS, null);
        }
        return {};
      });
      bench.session.start();
      const turn = enterTurn(bench.session);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(bench.codex.starts).toHaveLength(2);
      expect(turn.value).toBeDefined();
      turn.value?.leave();
      await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
      expect(bench.codex.starts.length).toBeGreaterThan(2);
      expect(bench.codex.starts.length).toBeLessThanOrEqual(12);
      expect(bench.renewalCount()).toBe(0);
    });

    it("restarts too when the token was already expired at the start", async () => {
      const bench = benchSession({ lifeMs: -MINUTE_MS });
      bench.codex.answer("account/read", (params) => {
        const isFirstCodex = bench.codex.starts.length === 1;
        if ((params as { refreshToken: boolean }).refreshToken) {
          bench.writeLogin("second");
          bench.codex.answer("account/read", () => CHATGPT_ACCOUNT);
        }
        if (isFirstCodex) {
          throw new Error("no network");
        }
        return CHATGPT_ACCOUNT;
      });
      bench.session.start();
      await vi.advanceTimersByTimeAsync(2 * MINUTE_MS);
      expect(bench.codex.starts).toHaveLength(2);
    });

    it("never renews the former login over a new one", async () => {
      const bench = benchSession({ lifeMs: 60 * MINUTE_MS });
      bench.session.start();
      await settle();
      const turn = enterTurn(bench.session);
      await settle();
      bench.writeLogin("second", 12 * MINUTE_MS);
      await vi.advanceTimersByTimeAsync(55 * MINUTE_MS);
      expect(bench.renewalCount()).toBe(0);
      expect(bench.codex.starts).toHaveLength(1);
      turn.value?.leave();
      await settle();
      expect(bench.codex.starts).toHaveLength(2);
    });
  });

  it("logs nothing of the login", async () => {
    const bench = benchSession({ lifeMs: 20 * MINUTE_MS });
    bench.session.start();
    await settle();
    bench.writeLogin("second");
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    const text = bench.lines().join("\n");
    expect(bench.session.tokens()).toHaveLength(6);
    expect(leaksOf(text, bench.session.tokens())).toEqual([]);
    expect(text).not.toContain("nobody@example.org");
  });
});
