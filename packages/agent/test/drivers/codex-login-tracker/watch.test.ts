import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CodexLoginTracker } from "../../../src/drivers/codex-login-tracker.ts";
import { madeUpLogin, temporaryHome, writeCodexLogin } from "../../helpers.ts";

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
});

describe("CodexLoginTracker.watch", () => {
  it("reads the login at once, then before it tells each change", () => {
    const home = temporaryHome();
    writeCodexLogin(home, madeUpLogin("first", 1).file);
    const tracker = new CodexLoginTracker(home);
    const tokenCounts: number[] = [];
    tracker.watch(() => {
      tokenCounts.push(tracker.tokens.length);
    });
    expect(tracker.tokens).toHaveLength(3);
    writeCodexLogin(home, madeUpLogin("second", 1).file);
    vi.advanceTimersByTime(5_000);
    expect(tokenCounts).toEqual([6]);
  });

  it("watches once, however many times it is called", () => {
    const tracker = new CodexLoginTracker(temporaryHome());
    tracker.watch(vi.fn());
    tracker.watch(vi.fn());
    expect(vi.getTimerCount()).toBe(1);
  });
});
