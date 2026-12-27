import { describe, expect, it } from "vitest";

import { SignOutState } from "../../src/lib/sign-out-state.ts";

describe("SignOutState.follow", () => {
  it("calls back at each sign-out until the returned function is called", () => {
    const state = new SignOutState();
    let count = 0;
    const stopFollowing = state.follow(() => {
      count += 1;
    });
    state.begin();
    state.end();
    state.begin();
    stopFollowing();
    state.begin();
    expect(count).toBe(2);
  });
});
