import { describe, expect, it } from "vitest";

import { SignOutState } from "../../src/lib/sign-out-state.ts";

describe("SignOutState.begin", () => {
  it("says that the page is being left before it tells the inputs, which must save nothing", () => {
    const state = new SignOutState();
    const seen: boolean[] = [];
    state.follow(() => seen.push(state.isLeaving));
    expect(state.isLeaving).toBe(false);
    state.begin();
    expect(seen).toEqual([true]);
  });
});
