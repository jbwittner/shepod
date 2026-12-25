import { describe, expect, it } from "vitest";

import { SignInLimit } from "../../../src/api/sign-in-limit.ts";

describe("SignInLimit.recordFailure", () => {
  it("forgets the failures of an earlier minute, so that rare mistakes never block", () => {
    let now = 0;
    const limit = new SignInLimit(() => now);
    for (let index = 0; index < 50; index += 1) {
      limit.recordFailure();
      now += 10_000;
      expect(limit.retryAfterSeconds()).toBeUndefined();
    }
  });
});
