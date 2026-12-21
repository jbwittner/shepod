import { describe, expect, it } from "vitest";

import { SessionCookies } from "../../../src/api/session-cookies.ts";

/** A fixed instant: 2026-12-21T00:00:00Z. */
const NOW_MS = Date.UTC(2026, 11, 21);

describe("SessionCookies.issue", () => {
  it("sets an HttpOnly, Secure, SameSite=Strict session cookie for the whole site, for 30 days", () => {
    const header = new SessionCookies("front-token-0123456789", () => NOW_MS).issue();
    expect(header).toMatch(/^shepod_session=[^;]+; /);
    expect(header).toContain("; HttpOnly");
    expect(header).toContain("; Secure");
    expect(header).toContain("; SameSite=Strict");
    expect(header).toContain("; Path=/");
    expect(header).toContain("; Max-Age=2592000");
  });

  it("never puts the front token in the cookie", () => {
    const header = new SessionCookies("front-token-0123456789", () => NOW_MS).issue();
    expect(header).not.toContain("front-token-0123456789");
  });
});
