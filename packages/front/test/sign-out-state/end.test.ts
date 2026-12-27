import { describe, expect, it } from "vitest";

import { SignOutState } from "../../src/lib/sign-out-state.ts";

describe("SignOutState.end", () => {
  it("lets the next page keep its texts", () => {
    const state = new SignOutState();
    state.begin();
    state.end();
    expect(state.isLeaving).toBe(false);
  });
});
