import { describe, expect, it } from "vitest";

import { SignInLimit } from "../../../src/api/sign-in-limit.ts";

/** Records this many failures. */
function failTimes(limit: SignInLimit, count: number): void {
  for (let index = 0; index < count; index += 1) {
    limit.recordFailure();
  }
}

describe("SignInLimit.retryAfterSeconds", () => {
  it("is undefined until the tenth failure, then the time left of the minute", () => {
    let now = 5_000;
    const limit = new SignInLimit(() => now);
    expect(limit.retryAfterSeconds()).toBeUndefined();
    failTimes(limit, 9);
    expect(limit.retryAfterSeconds()).toBeUndefined();
    now += 20_500;
    failTimes(limit, 1);
    expect(limit.retryAfterSeconds()).toBe(40);
  });

  it("is undefined again once the minute has passed, and the count starts over", () => {
    let now = 0;
    const limit = new SignInLimit(() => now);
    failTimes(limit, 10);
    now = 59_999;
    expect(limit.retryAfterSeconds()).toBe(1);
    now = 60_000;
    expect(limit.retryAfterSeconds()).toBeUndefined();
    failTimes(limit, 9);
    expect(limit.retryAfterSeconds()).toBeUndefined();
  });
});
