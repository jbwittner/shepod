import { describe, expect, it } from "vitest";

import { SessionCookies } from "../../../src/api/session-cookies.ts";

/** A fixed instant: 2026-12-21T00:00:00Z. */
const NOW_MS = Date.UTC(2026, 11, 21);

/** Thirty days and one second, in milliseconds: just past a session's lifetime. */
const PAST_LIFETIME_MS = (30 * 24 * 3600 + 1) * 1000;

/** The Cookie header a browser sends back for this Set-Cookie header, next to another cookie. */
function cookieHeaderFor(setCookie: string): string {
  const pair = setCookie.split(";")[0] ?? "";
  return `theme=dark; ${pair}`;
}

describe("SessionCookies.isSignedIn", () => {
  it("accepts the cookie it issued", () => {
    const cookies = new SessionCookies("front-token-0123456789", () => NOW_MS);
    expect(cookies.isSignedIn(cookieHeaderFor(cookies.issue()))).toBe(true);
  });

  it("refuses a request without a cookie, or without the session cookie", () => {
    const cookies = new SessionCookies("front-token-0123456789", () => NOW_MS);
    expect(cookies.isSignedIn(undefined)).toBe(false);
    expect(cookies.isSignedIn("theme=dark")).toBe(false);
  });

  it("refuses a cookie signed with another front token", () => {
    const issuedBefore = new SessionCookies("old-front-token-0123", () => NOW_MS).issue();
    const cookies = new SessionCookies("front-token-0123456789", () => NOW_MS);
    expect(cookies.isSignedIn(cookieHeaderFor(issuedBefore))).toBe(false);
  });

  it("refuses a cookie whose expiry was changed", () => {
    const cookies = new SessionCookies("front-token-0123456789", () => NOW_MS);
    const forged = cookieHeaderFor(cookies.issue()).replace(/=(\d)/, "=9$1");
    expect(cookies.isSignedIn(forged)).toBe(false);
  });

  it("refuses an expired cookie, even when the browser still sends it", () => {
    const issued = new SessionCookies("front-token-0123456789", () => NOW_MS).issue();
    const later = new SessionCookies("front-token-0123456789", () => NOW_MS + PAST_LIFETIME_MS);
    expect(later.isSignedIn(cookieHeaderFor(issued))).toBe(false);
  });

  it("refuses a malformed cookie", () => {
    const cookies = new SessionCookies("front-token-0123456789", () => NOW_MS);
    expect(cookies.isSignedIn("shepod_session=")).toBe(false);
    expect(cookies.isSignedIn("shepod_session=not-a-session")).toBe(false);
    expect(cookies.isSignedIn("shepod_session=123.short")).toBe(false);
  });
});
