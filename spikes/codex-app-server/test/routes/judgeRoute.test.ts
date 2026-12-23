import { describe, expect, it } from "vitest";

import { judgeRoute } from "../../routes.ts";

describe("judgeRoute", () => {
  it("is closed when only the free run left a trace", () => {
    expect(judgeRoute(true, false)).toBe("closed");
  });

  it("is open when a restricted run left a trace too", () => {
    expect(judgeRoute(true, true)).toBe("open");
  });

  it("is not proven when no run left a trace: the route may never have been tried", () => {
    expect(judgeRoute(false, false)).toBe("not proven");
  });

  it("is not proven when the free run left no trace, even if a restricted one did", () => {
    expect(judgeRoute(false, true)).toBe("not proven");
  });
});
