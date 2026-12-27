import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { quotaWindow } from "../../../src/drivers/quota-window.ts";

const NOW = new Date("2026-12-27T12:00:00.000Z");
const NOW_SECONDS = NOW.getTime() / 1000;
const DAY_SECONDS = 86_400;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("quotaWindow", () => {
  it("gives the length, the share and the reset time", () => {
    expect(quotaWindow(300, 42, NOW_SECONDS + 3600)).toEqual({
      minutes: 300,
      usedPercent: 42,
      resetsAt: "2026-12-27T13:00:00.000Z",
    });
  });

  it("cuts the share to what a gauge can show, with one decimal", () => {
    expect(quotaWindow(300, 107, undefined)).toEqual({ minutes: 300, usedPercent: 100 });
    expect(quotaWindow(300, 7.000000000000001, undefined)).toEqual({
      minutes: 300,
      usedPercent: 7,
    });
  });

  it("leaves out a reset time that makes no sense, and keeps the window", () => {
    const window = { minutes: 300, usedPercent: 42 };

    expect(quotaWindow(300, 42, NOW.getTime())).toEqual(window);
    expect(quotaWindow(300, 42, 7_200)).toEqual(window);
    expect(quotaWindow(300, 42, NOW_SECONDS - 367 * DAY_SECONDS)).toEqual(window);
    expect(quotaWindow(300, 42, NOW_SECONDS + 367 * DAY_SECONDS)).toEqual(window);
    expect(quotaWindow(300, 42, Number.NaN)).toEqual(window);
  });

  it("keeps a reset time that has passed, even long ago: the share is then an old one", () => {
    expect(quotaWindow(300, 42, NOW_SECONDS - 2 * DAY_SECONDS)?.resetsAt).toBe(
      "2026-12-25T12:00:00.000Z",
    );
    expect(quotaWindow(300, 42, NOW_SECONDS - 60)?.resetsAt).toBe("2026-12-27T11:59:00.000Z");
  });

  it("gives nothing for a share or a length that cannot be used", () => {
    expect(quotaWindow(300, Number.NaN, undefined)).toBeUndefined();
    expect(quotaWindow(300, -1, undefined)).toBeUndefined();
    expect(quotaWindow(0, 42, undefined)).toBeUndefined();
    expect(quotaWindow(1.5, 42, undefined)).toBeUndefined();
    expect(quotaWindow(10_000_000, 42, undefined)).toBeUndefined();
  });
});
