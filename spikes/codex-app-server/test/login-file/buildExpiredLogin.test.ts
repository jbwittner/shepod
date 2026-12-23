import { describe, expect, it } from "vitest";
import { z } from "zod";

import { buildExpiredLogin, type Fingerprint } from "../../login-file.ts";

/** The form to imitate, with made-up hashes. */
const LIKE: Fingerprint = {
  keys: ["OPENAI_API_KEY", "auth_mode", "last_refresh", "later_key", "tokens"],
  mode: "0600",
  lastRefresh: "2026-12-23T00:00:00Z",
  tokens: { access_token: "aaaaaaaa", id_token: "bbbbbbbb", refresh_token: "cccccccc" },
};

const LoginSchema = z.object({
  auth_mode: z.string(),
  last_refresh: z.string(),
  later_key: z.unknown(),
  tokens: z.record(z.string(), z.string()),
});

/** Reads the claims of a token of three parts. */
function readClaims(token: string | undefined): unknown {
  const part = token?.split(".")[1] ?? "";
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

describe("buildExpiredLogin", () => {
  it("has the same keys and the same tokens, and nothing of what it imitates", () => {
    const text = buildExpiredLogin(LIKE);
    const login = LoginSchema.parse(JSON.parse(text));

    expect(Object.keys(z.record(z.string(), z.unknown()).parse(JSON.parse(text))).sort()).toEqual(
      LIKE.keys,
    );
    expect(Object.keys(login.tokens).sort()).toEqual([
      "access_token",
      "account_id",
      "id_token",
      "refresh_token",
    ]);
    expect(login.auth_mode).toBe("chatgpt");
    expect(login.later_key).toBeNull();
    expect(text).not.toMatch(/aaaaaaaa|bbbbbbbb|cccccccc|2026-12-23T00:00:00Z/);
  });

  it("holds tokens that have expired, and a renewal of the past", () => {
    const login = LoginSchema.parse(JSON.parse(buildExpiredLogin(LIKE)));
    const now = Date.now();

    for (const name of ["access_token", "id_token"]) {
      const { exp } = z.object({ exp: z.number() }).parse(readClaims(login.tokens[name]));
      expect(exp * 1000).toBeLessThan(now);
    }
    expect(Date.parse(login.last_refresh)).toBeLessThan(now);
  });
});
