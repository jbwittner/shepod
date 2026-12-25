import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StartFailures } from "../../../src/drivers/start-failures.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("StartFailures.clear", () => {
  it("ends the excess, but still counts those of the last minute", () => {
    const failures = new StartFailures();
    failures.add();
    failures.add();
    failures.add();
    failures.clear();
    expect(failures.areTooMany).toBe(false);
    expect(failures.add()).toBe(8_000);
    expect(failures.areTooMany).toBe(true);
  });

  it("leaves nothing of the failures older than a minute", () => {
    const failures = new StartFailures();
    failures.add();
    failures.add();
    failures.clear();
    vi.advanceTimersByTime(60_000);
    expect(failures.add()).toBe(1_000);
    expect(failures.areTooMany).toBe(false);
  });
});
