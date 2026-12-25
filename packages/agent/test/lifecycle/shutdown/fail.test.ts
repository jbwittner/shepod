import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchShutdown, SHUTDOWN_STEPS } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Shutdown.fail", () => {
  it("closes Codex as a signal does, then exits with 1", async () => {
    const { shutdown, steps, exitCodes } = benchShutdown();
    await shutdown.fail("the API did not start");
    expect(steps).toEqual(SHUTDOWN_STEPS);
    expect(exitCodes).toEqual([1]);
  });
});
