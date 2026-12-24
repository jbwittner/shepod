import { describe, expect, it } from "vitest";

import type { CodexLogin } from "../../../src/drivers/codex-login.ts";
import { isSameLogin } from "../../../src/drivers/codex-login-tracker.ts";

/** A login of this digest with these tokens. */
function login(id: string, tokens: string[]): CodexLogin {
  return { id, tokens, expiresAt: undefined, workspace: undefined };
}

describe("isSameLogin", () => {
  it("compares the tokens, not the file", () => {
    expect(isSameLogin(login("a", ["one", "two"]), login("b", ["one", "two"]))).toBe(true);
    expect(isSameLogin(login("a", ["one", "two"]), login("b", ["one", "three"]))).toBe(false);
    expect(isSameLogin(login("a", ["one"]), login("b", ["one", "two"]))).toBe(false);
  });

  it("compares the files of logins without a token that is known", () => {
    expect(isSameLogin(login("a", []), login("a", []))).toBe(true);
    expect(isSameLogin(login("a", []), login("b", []))).toBe(false);
  });

  it("tells apart a login and none", () => {
    expect(isSameLogin(undefined, undefined)).toBe(true);
    expect(isSameLogin(login("a", ["one"]), undefined)).toBe(false);
  });
});
