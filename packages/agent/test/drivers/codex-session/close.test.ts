import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiskLock } from "../../../src/config/disk-lock.ts";
import { benchSession, CHATGPT_ACCOUNT, enterTurn, outcomeOf, settle } from "../../helpers.ts";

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

/** Tells whether another process could take the lock of this home. */
function isLockFree(home: string): boolean {
  const other = new DiskLock(home);
  const isFree = other.tryLock();
  other.release();
  return isFree;
}

describe("CodexSession.close", () => {
  it("closes Codex, frees the lock, leaves no timer and starts nothing again", async () => {
    const { home, codex, session } = benchSession();
    session.start();
    await settle();
    await Promise.all([session.close(), session.close()]);
    expect(codex.starts[0]?.wasClosed()).toBe(true);
    expect(isLockFree(home)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    session.start();
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    await session.close();
    expect(codex.starts).toHaveLength(1);
  });

  it("does nothing more after a close that came before the start", async () => {
    const { codex, session } = benchSession();
    await session.close();
    session.start();
    await settle();
    expect(codex.starts).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects the turns that wait, and the next ones", async () => {
    const { session } = benchSession();
    const held = enterTurn(session);
    await session.close();
    await settle();
    expect(held).toEqual({ error: "The agent is stopping." });
    const late = enterTurn(session);
    await settle();
    expect(late).toEqual({ error: "The agent is stopping." });
  });

  it("waits for the renewal, then closes Codex, then frees the lock", async () => {
    const renewal = Promise.withResolvers<unknown>();
    const { home, codex, session, lock } = benchSession({
      lifeMs: 20 * MINUTE_MS,
      answers: {
        "account/read": (params) => {
          let result: unknown = CHATGPT_ACCOUNT;
          if ((params as { refreshToken: boolean }).refreshToken) {
            result = renewal.promise;
          }
          return result;
        },
      },
    });
    const wasRunningAtRelease: (boolean | undefined)[] = [];
    const release = lock.release.bind(lock);
    vi.spyOn(lock, "release").mockImplementation(() => {
      wasRunningAtRelease.push(codex.starts[0]?.isRunning());
      release();
    });
    session.start();
    await settle();
    const closed = outcomeOf(session.close());
    await vi.advanceTimersByTimeAsync(40_000);
    expect(codex.starts[0]?.wasClosed()).toBe(false);
    expect(isLockFree(home)).toBe(false);
    renewal.resolve(CHATGPT_ACCOUNT);
    await settle();
    expect(closed).toHaveProperty("value");
    expect(wasRunningAtRelease).toEqual([false]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not wait for an account that is not answered", async () => {
    const { session } = benchSession({ answers: { "account/read": () => new Promise(() => {}) } });
    session.start();
    await settle();
    const closed = outcomeOf(session.close());
    await settle();
    expect(closed).toHaveProperty("value");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits for a start that may renew the login, then closes what it started", async () => {
    const initialized = Promise.withResolvers<unknown>();
    const { home, codex, session } = benchSession({
      lifeMs: 9 * MINUTE_MS,
      answers: { initialize: () => initialized.promise },
    });
    session.start();
    await settle();
    const closed = outcomeOf(session.close());
    await settle();
    expect(closed).toEqual({});
    expect(isLockFree(home)).toBe(false);
    initialized.resolve({});
    await settle();
    expect(closed).toHaveProperty("value");
    expect(codex.starts.map((start) => start.isRunning())).toEqual([false]);
    expect(isLockFree(home)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up a start in progress when the login is not to be renewed", async () => {
    const { home, codex, session, lines } = benchSession({
      answers: { initialize: () => new Promise(() => {}) },
    });
    session.start();
    await settle();
    const closed = outcomeOf(session.close());
    await settle();
    expect(closed).toHaveProperty("value");
    expect(codex.starts.map((start) => start.isRunning())).toEqual([false]);
    expect(isLockFree(home)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(lines().join()).not.toContain("tried again");
  });

  it("does not start again when the start in progress fails", async () => {
    const initialized = Promise.withResolvers<unknown>();
    const { codex, session } = benchSession({
      answers: { initialize: () => initialized.promise },
    });
    session.start();
    await settle();
    const closed = outcomeOf(session.close());
    initialized.reject(new Error("not today"));
    await settle();
    expect(closed).toHaveProperty("value");
    expect(vi.getTimerCount()).toBe(0);
    expect(codex.starts).toHaveLength(1);
  });

  it("leaves nothing while it waits for the lock, or for the next start", async () => {
    const locked = benchSession();
    const other = new DiskLock(locked.home);
    other.tryLock();
    locked.session.start();
    await locked.session.close();
    expect(vi.getTimerCount()).toBe(0);
    other.release();

    const ended = benchSession();
    ended.session.start();
    await settle();
    ended.codex.end();
    await settle();
    await ended.session.close();
    expect(vi.getTimerCount()).toBe(0);
    expect(ended.codex.starts).toHaveLength(1);
  });

  it("does not start the next Codex when it comes during a restart", async () => {
    const closing = Promise.withResolvers<undefined>();
    const { codex, session, writeLogin } = benchSession({
      wrapStart: (startCodex) => async (home) => {
        const running = await startCodex(home);
        return {
          ...running,
          close: async () => {
            await closing.promise;
            await running.close();
          },
        };
      },
    });
    session.start();
    await settle();
    writeLogin("second");
    await vi.advanceTimersByTimeAsync(31_000);
    const closed = outcomeOf(session.close());
    await settle();
    expect(closed).toEqual({});
    closing.resolve(undefined);
    await settle();
    expect(closed).toHaveProperty("value");
    expect(codex.starts).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
