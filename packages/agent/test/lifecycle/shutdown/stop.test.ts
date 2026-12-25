import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchSession, benchShutdown, settle, SHUTDOWN_STEPS } from "../../helpers.ts";

/** A part of the agent that never ends. */
const NEVER = (): Promise<void> => new Promise(() => {});

/** Resolves after this time, by the fake timers. */
function pause(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Shutdown.stop", () => {
  it("stops the connection, the starts of Codex, the turns, their driver, Codex, then the API, and exits with 0", async () => {
    const { shutdown, steps, exitCodes } = benchShutdown();
    await shutdown.stop("SIGTERM");
    expect(steps).toEqual(SHUTDOWN_STEPS);
    expect(exitCodes).toEqual([0]);
  });

  it("does it once, however many signals come", async () => {
    const { shutdown, steps, exitCodes } = benchShutdown();
    await Promise.all([shutdown.stop("SIGTERM"), shutdown.stop("SIGINT")]);
    expect(steps).toEqual(SHUTDOWN_STEPS);
    expect(exitCodes).toEqual([0]);
  });

  it("closes Codex after 11 s when the turns do not end", async () => {
    const { shutdown, steps, exitCodes } = benchShutdown({ runner: { stopAll: NEVER } });
    void shutdown.stop("SIGTERM");
    await vi.advanceTimersByTimeAsync(10_999);
    expect(steps).toEqual(["checks", "connection", "start"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(steps).toEqual(["checks", "connection", "start", "codex", "api"]);
    expect(exitCodes).toEqual([0]);
  });

  it.each([
    [
      "94 s with Codex, whose login may be being renewed",
      { session: { prepareClose: () => {}, close: NEVER } },
      94_000,
    ],
    ["15 s without Codex", { session: undefined, closeApi: NEVER }, 15_000],
  ])("exits with 1 after %s", async (_, parts, timeoutMs) => {
    const { shutdown, exitCodes } = benchShutdown(parts);
    void shutdown.stop("SIGTERM");
    await vi.advanceTimersByTimeAsync(timeoutMs - 1);
    expect(exitCodes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(exitCodes).toEqual([1]);
  });

  it("closes Codex and the API even when what comes before fails, then exits with 1", async () => {
    const { shutdown, steps, exitCodes, lines } = benchShutdown({
      stopChecks: () => {
        throw new TypeError("secret words");
      },
      connection: {
        stop: () => {
          throw new RangeError("secret words");
        },
      },
      runner: { stopAll: () => Promise.reject(new Error("secret words")) },
    });
    await shutdown.stop("SIGTERM");
    expect(steps).toEqual(["start", "codex", "api"]);
    expect(exitCodes).toEqual([1]);
    expect(lines().join()).toContain("RangeError");
    expect(lines().join()).not.toContain("secret");
  });

  it("ends in time when Codex would start again just then, for a login to renew", async () => {
    // The longest answers that the session waits for: 30 s for the start, 50 s for the renewal.
    const answers = {
      initialize: () => ({}),
      "account/read": (params: unknown) => {
        let account = NEVER();
        if ((params as { refreshToken: boolean }).refreshToken) {
          account = pause(49_900);
        }
        return account;
      },
    };
    const { codex, session } = benchSession({ lifeMs: 4 * 60_000, answers });
    session.start();
    await settle();
    codex.answer("initialize", () => pause(29_900));
    // It is to start again in 1 s, while the turns end.
    codex.end();
    await settle();
    const { shutdown, exitCodes } = benchShutdown({ session, runner: { stopAll: NEVER } });
    void shutdown.stop("SIGTERM");
    await vi.advanceTimersByTimeAsync(74_999);
    expect(exitCodes).toEqual([0]);
    expect(codex.starts).toHaveLength(1);
  });

  it("ends in time when a start did not renew a login to renew, and a whole renewal follows", async () => {
    // The longest of each: 30 s for the start, 50 s for the renewal, 12 s for the end of Codex.
    const answers = {
      initialize: () => pause(29_900),
      "account/read": (params: unknown) => {
        let account = NEVER();
        if ((params as { refreshToken: boolean }).refreshToken) {
          account = pause(49_900);
        }
        return account;
      },
    };
    const { session, renewalCount } = benchSession({
      lifeMs: 4 * 60_000,
      answers,
      wrapStart: (start) => async (home, signal) => {
        const process = await start(home, signal);
        const end = process.close.bind(process);
        process.close = async () => {
          await pause(11_900);
          await end();
        };
        return process;
      },
    });
    session.start();
    await settle();
    const { shutdown, exitCodes } = benchShutdown({ session, runner: { stopAll: NEVER } });
    void shutdown.stop("SIGTERM");
    await vi.advanceTimersByTimeAsync(93_999);
    expect(renewalCount()).toBe(1);
    expect(exitCodes).toEqual([0]);
  });

  it("ends in time during a start that renews the login", async () => {
    const { codex, session, writeLogin } = benchSession({
      lifeMs: 4 * 60_000,
      answers: { initialize: () => pause(29_900), "account/read": NEVER },
    });
    session.start();
    await settle();
    const { shutdown, exitCodes } = benchShutdown({ session, runner: { stopAll: NEVER } });
    void shutdown.stop("SIGTERM");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(codex.starts[0]?.wasClosed()).toBe(false);
    writeLogin("renewed by codex");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(codex.starts[0]?.wasClosed()).toBe(true);
    expect(exitCodes).toEqual([0]);
  });
});
