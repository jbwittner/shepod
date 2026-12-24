import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { endTurns } from "../../../src/turns/end-turns.ts";
import { spyOnLogs } from "../../helpers.ts";

const TIMEOUT_MS = 11_000;

/** A step of the shutdown that ends when the test says so, and how often it was started. */
function pendingStep(): { start: () => Promise<void>; startCount: () => number; end: () => void } {
  const step = Promise.withResolvers<undefined>();
  let count = 0;
  return {
    start: async () => {
      count += 1;
      await step.promise;
    },
    startCount: () => count,
    end: () => {
      step.resolve(undefined);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("endTurns", () => {
  it("stops the turns, then closes the driver, and ends with it without waiting longer", async () => {
    const [runner, driver] = [pendingStep(), pendingStep()];
    const onEnd = vi.fn();
    void endTurns({ stopAll: runner.start }, { close: driver.start }, TIMEOUT_MS).then(onEnd);
    await vi.advanceTimersByTimeAsync(0);
    expect([runner.startCount(), driver.startCount()]).toEqual([1, 0]);

    runner.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(driver.startCount()).toBe(1);
    expect(onEnd).not.toHaveBeenCalled();

    driver.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(onEnd).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up a driver that takes too long, and says so: what follows needs its time", async () => {
    const lines = spyOnLogs();
    const [runner, driver] = [pendingStep(), pendingStep()];
    const onEnd = vi.fn();
    void endTurns({ stopAll: runner.start }, { close: driver.start }, TIMEOUT_MS).then(onEnd);
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1000);
    runner.end();
    await vi.advanceTimersByTimeAsync(999);
    expect(onEnd).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onEnd).toHaveBeenCalledOnce();
    expect(lines().join("\n")).toContain("the turns did not end in time");
  });

  it("never rejects, whichever step fails", async () => {
    const lines = spyOnLogs();
    /** A step that fails. */
    function fail(): Promise<void> {
      return Promise.reject(new Error("broken"));
    }
    /** A step that works. */
    function succeed(): Promise<void> {
      return Promise.resolve();
    }

    await endTurns({ stopAll: fail }, { close: succeed }, TIMEOUT_MS);
    await endTurns({ stopAll: succeed }, { close: fail }, TIMEOUT_MS);

    expect(lines()).toHaveLength(2);
    expect(lines().join("\n")).not.toContain("broken");
  });
});
