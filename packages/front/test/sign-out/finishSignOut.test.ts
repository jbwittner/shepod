import { describe, expect, it } from "vitest";

import { keepReturnPath } from "../../src/lib/return-path.ts";
import { finishSignOut } from "../../src/lib/sign-out.ts";
import { SignOutState } from "../../src/lib/sign-out-state.ts";
import { FakeStorage } from "../helpers.ts";

describe("finishSignOut", () => {
  it("forgets the path kept while the page was left, and lets the next page keep its texts", () => {
    const session = new FakeStorage();
    const state = new SignOutState();
    state.begin();
    keepReturnPath(session, "/");
    finishSignOut({ state, session });
    expect(session.length).toBe(0);
    expect(state.isLeaving).toBe(false);
  });

  it("keeps the path of a session that ended by itself", () => {
    const session = new FakeStorage();
    keepReturnPath(session, "/");
    finishSignOut({ state: new SignOutState(), session });
    expect(session.length).toBe(1);
  });
});
