import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { waitAtMost } from "../../../src/drivers/wait-at-most.ts";
import { outcomeOf, settle } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("waitAtMost", () => {
  it("tells that the promise came in time, and leaves no timer", async () => {
    const promise = Promise.withResolvers<undefined>();
    const outcome = outcomeOf(waitAtMost(promise.promise, 1_000));
    await vi.advanceTimersByTimeAsync(999);
    expect(outcome).toEqual({});
    promise.resolve(undefined);
    await settle();
    expect(outcome).toEqual({ value: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops waiting after the delay", async () => {
    const outcome = outcomeOf(waitAtMost(new Promise(() => {}), 1_000));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(outcome).toEqual({ value: false });
  });
});
