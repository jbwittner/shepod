import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { waitForEnd } from "../../../src/drivers/codex-rpc.ts";
import { outcomeOf } from "../../helpers.ts";

/** An end that never comes. */
function noEnd(): Promise<void> {
  return new Promise(() => {});
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("waitForEnd", () => {
  it("resolves as soon as Codex ends, and leaves no timer", async () => {
    await waitForEnd(Promise.resolve());
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["1 s when nothing shorter is said", undefined, 1_000],
    ["1 s when more is left", 5_000, 1_000],
    ["what is left when it is less", 200, 200],
  ])("waits no longer than %s", async (_, longestMs, expectedMs) => {
    const outcome = outcomeOf(waitForEnd(noEnd(), longestMs));
    await vi.advanceTimersByTimeAsync(expectedMs - 1);
    expect("value" in outcome).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect("value" in outcome).toBe(true);
  });

  it.each([0, -5])("does not wait when %i ms are left", async (longestMs) => {
    await waitForEnd(noEnd(), longestMs);
    expect(vi.getTimerCount()).toBe(0);
  });
});
