import { describe, expect, it } from "vitest";

import { SessionCookies } from "../../../src/api/session-cookies.ts";

describe("SessionCookies.clear", () => {
  it("empties the session cookie with the attributes it was set with, and expires it at once", () => {
    const header = new SessionCookies("front-token-0123456789").clear();
    expect(header).toMatch(/^shepod_session=; /);
    expect(header).toContain("; HttpOnly");
    expect(header).toContain("; Secure");
    expect(header).toContain("; SameSite=Strict");
    expect(header).toContain("; Path=/");
    expect(header).toContain("; Max-Age=0");
  });
});
