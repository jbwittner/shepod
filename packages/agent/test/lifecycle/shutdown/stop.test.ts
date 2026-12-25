import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchShutdown, SHUTDOWN_STEPS } from "../../helpers.ts";

/** A part of the agent that never ends. */
const NEVER = (): Promise<void> => new Promise(() => {});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Shutdown.stop", () => {
  it("stops the connection, the turns, their driver, Codex, then the API, and exits with 0", async () => {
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
    expect(steps).toEqual(["checks", "connection"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(steps).toEqual(["checks", "connection", "codex", "api"]);
    expect(exitCodes).toEqual([0]);
  });

  it.each([
    ["75 s with Codex, whose login may be being renewed", { session: { close: NEVER } }, 75_000],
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
    expect(steps).toEqual(["codex", "api"]);
    expect(exitCodes).toEqual([1]);
    expect(lines().join()).toContain("RangeError");
    expect(lines().join()).not.toContain("secret");
  });
});
