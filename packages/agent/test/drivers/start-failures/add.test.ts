import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StartFailures } from "../../../src/drivers/start-failures.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("StartFailures.add", () => {
  it("gives a longer delay each time, 30 seconds at most", () => {
    const failures = new StartFailures();
    const delays = Array.from({ length: 7 }, () => failures.add());
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });

  it("finds too many of three in a minute", () => {
    const failures = new StartFailures();
    failures.add();
    failures.add();
    expect(failures.areTooMany).toBe(false);
    failures.add();
    expect(failures.areTooMany).toBe(true);
  });

  it("finds too many of three in a row without an answer, however far apart", () => {
    const failures = new StartFailures();
    for (let count = 0; count < 3; count += 1) {
      vi.advanceTimersByTime(120_000);
      failures.add();
    }
    expect(failures.areTooMany).toBe(true);
  });
});
