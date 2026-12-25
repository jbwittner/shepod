import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchShutdown, SHUTDOWN_STEPS } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Shutdown.crash", () => {
  it("closes Codex as a signal does, then exits with 1", async () => {
    const { shutdown, steps, exitCodes } = benchShutdown();
    await shutdown.crash(new RangeError("too long"));
    expect(steps).toEqual(SHUTDOWN_STEPS);
    expect(exitCodes).toEqual([1]);
  });

  it("logs the name of the error, never its message", async () => {
    const { shutdown, lines } = benchShutdown();
    await shutdown.crash(new RangeError("secret words"));
    expect(lines()[0]).toContain('"level":"error"');
    expect(lines()[0]).toContain('"error":"RangeError"');
    expect(lines().join()).not.toContain("secret");
  });

  it("goes on with a shutdown in progress, which then exits with 1", async () => {
    const closing = Promise.withResolvers<undefined>();
    const { shutdown, steps, exitCodes } = benchShutdown({
      session: { prepareClose: () => {}, close: () => closing.promise },
    });
    void shutdown.stop("SIGTERM");
    await vi.advanceTimersByTimeAsync(0);
    const crashed = shutdown.crash(new Error("late"));
    expect(exitCodes).toEqual([]);
    closing.resolve(undefined);
    await crashed;
    expect(steps).toEqual(["checks", "connection", "turns", "driver", "api"]);
    expect(exitCodes).toEqual([1]);
  });

  it("logs the first of many errors only: the log itself may be what fails", async () => {
    const { shutdown, lines } = benchShutdown();
    await Promise.all([shutdown.crash(new Error("one")), shutdown.crash(new Error("two"))]);
    expect(lines().filter((line) => line.includes('"level":"error"'))).toHaveLength(1);
  });
});
