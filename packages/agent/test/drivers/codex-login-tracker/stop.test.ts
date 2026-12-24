import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CodexLoginTracker } from "../../../src/drivers/codex-login-tracker.ts";
import { temporaryHome } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("CodexLoginTracker.stop", () => {
  it("leaves no timer, and does nothing before a watch", () => {
    const tracker = new CodexLoginTracker(temporaryHome());
    tracker.stop();
    tracker.watch(vi.fn());
    expect(vi.getTimerCount()).toBe(1);
    tracker.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
