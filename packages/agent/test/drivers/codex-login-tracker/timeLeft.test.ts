import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CodexLoginTracker } from "../../../src/drivers/codex-login-tracker.ts";
import { madeUpLogin, temporaryHome, writeCodexLogin } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** The time left to a token that says this expiry. */
function timeLeftOf(exp: unknown): number {
  const home = temporaryHome();
  writeCodexLogin(home, madeUpLogin("first", exp).file);
  const tracker = new CodexLoginTracker(home);
  tracker.read();
  return tracker.timeLeft();
}

describe("CodexLoginTracker.timeLeft", () => {
  it("follows the clock, also after the expiry", () => {
    vi.setSystemTime(1_000_000);
    expect(timeLeftOf(1_060)).toBe(60_000);
    vi.setSystemTime(1_070_000);
    expect(timeLeftOf(1_060)).toBe(-10_000);
  });

  it("is without end when the token does not say it, or without a login", () => {
    expect(timeLeftOf("soon")).toBe(Number.POSITIVE_INFINITY);
    expect(new CodexLoginTracker(temporaryHome()).timeLeft()).toBe(Number.POSITIVE_INFINITY);
  });
});
