import { describe, expect, it } from "vitest";

import { signIn } from "../../src/lib/session.ts";
import { answering, answeringInTurn, unreachable } from "../helpers.ts";

describe("signIn", () => {
  it("posts the token, then reads the session back, and is signed in when the cookie holds", async () => {
    const core = answering(200, { actor: { name: "owner" } });
    expect(await signIn("the-front-token", core.fetcher)).toBe("signed_in");
    expect(core.sent).toEqual([
      { path: "/api/session", method: "POST", body: JSON.stringify({ token: "the-front-token" }) },
      { path: "/api/session", method: "GET", body: undefined },
    ]);
  });

  it("is a refused cookie when the core accepts the token but the browser kept no session", async () => {
    const core = answeringInTurn([
      { status: 200, body: { actor: { name: "owner" } } },
      { status: 401 },
    ]);
    expect(await signIn("the-front-token", core.fetcher)).toBe("cookie_refused");
  });

  it("is a wrong token when the core refuses it", async () => {
    expect(await signIn("not-the-token", answering(401).fetcher)).toBe("wrong_token");
  });

  it("is a wrong token, without asking the core, when the field is empty or too long", async () => {
    const core = answering(200, { actor: { name: "owner" } });
    expect(await signIn("", core.fetcher)).toBe("wrong_token");
    expect(await signIn("a".repeat(1025), core.fetcher)).toBe("wrong_token");
    expect(core.sent).toEqual([]);
  });

  it("is too many attempts when the core reads no more token for now", async () => {
    expect(await signIn("the-front-token", answering(429).fetcher)).toBe("too_many_attempts");
  });

  it("is unreachable when the core does not answer, or answers something else", async () => {
    expect(await signIn("the-front-token", unreachable())).toBe("unreachable");
    expect(await signIn("the-front-token", answering(503).fetcher)).toBe("unreachable");
  });
});
