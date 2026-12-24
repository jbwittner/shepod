import { describe, expect, it } from "vitest";

import type { CodexLogin } from "../../../src/drivers/codex-login.ts";
import { isSameWorkspace } from "../../../src/drivers/codex-login-tracker.ts";

/** A login of this workspace. */
function login(id: string, workspace: string | undefined): CodexLogin {
  return { id, tokens: [id], expiresAt: undefined, workspace };
}

describe("isSameWorkspace", () => {
  it("compares the workspaces, whatever the tokens", () => {
    expect(isSameWorkspace(login("a", "one"), login("b", "one"))).toBe(true);
    expect(isSameWorkspace(login("a", "one"), login("b", "two"))).toBe(false);
  });

  it("is false when one of them does not say it, or is missing", () => {
    expect(isSameWorkspace(login("a", undefined), login("b", undefined))).toBe(false);
    expect(isSameWorkspace(login("a", "one"), login("b", undefined))).toBe(false);
    expect(isSameWorkspace(undefined, undefined)).toBe(false);
  });
});
