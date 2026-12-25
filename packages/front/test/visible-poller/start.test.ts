import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakePolledPage } from "../helpers.ts";

const INTERVAL_MS = 10_000;

describe("VisiblePoller.start", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads every 10 s, first after 10 s", () => {
    const page = new FakePolledPage();
    page.poller.start();
    vi.advanceTimersByTime(INTERVAL_MS - 1);
    expect(page.readCount).toBe(0);
    vi.advanceTimersByTime(1);
    expect(page.readCount).toBe(1);
    vi.advanceTimersByTime(2 * INTERVAL_MS);
    expect(page.readCount).toBe(3);
  });

  it("skips the reads while the page is hidden, and goes on once it is seen", () => {
    const page = new FakePolledPage();
    page.poller.start();
    page.visibilityState = "hidden";
    vi.advanceTimersByTime(3 * INTERVAL_MS);
    expect(page.readCount).toBe(0);
    page.visibilityState = "visible";
    vi.advanceTimersByTime(INTERVAL_MS);
    expect(page.readCount).toBe(1);
  });

  it("reads nothing more once stopped", () => {
    const page = new FakePolledPage();
    const stop = page.poller.start();
    vi.advanceTimersByTime(INTERVAL_MS);
    stop();
    vi.advanceTimersByTime(3 * INTERVAL_MS);
    expect(page.readCount).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
