import { SessionSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import { type RunningCore, startCore, TEST_FRONT_TOKEN } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

/** Posts this body to the core's /api/session from the page's own origin. */
function postSession(running: RunningCore, body: string): Promise<Response> {
  return fetch(`${running.url}/api/session`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: running.url },
    body,
  });
}

describe("POST /api/session", () => {
  it("signs in with the front token: answers the actor and sets the session cookie", async () => {
    core = await startCore();
    const response = await postSession(core, JSON.stringify({ token: TEST_FRONT_TOKEN }));
    expect(response.status).toBe(200);
    expect(SessionSchema.parse(await response.json())).toEqual({ actor: { name: "owner" } });
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/^shepod_session=[^;]+;/);
    expect(setCookie).toContain("HttpOnly");
  });

  it("refuses another token with 401, without a cookie", async () => {
    core = await startCore();
    const response = await postSession(core, JSON.stringify({ token: "not-the-front-token" }));
    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("refuses a body that is not a sign-in request with 400", async () => {
    core = await startCore();
    const response = await postSession(core, JSON.stringify({ password: TEST_FRONT_TOKEN }));
    expect(response.status).toBe(400);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("refuses a body over 100 kB with 413: only the conversations' routes read more", async () => {
    core = await startCore();
    const response = await postSession(core, JSON.stringify({ token: "a".repeat(110_000) }));
    expect(response.status).toBe(413);
  });

  it("refuses a sign-in from another origin with 403", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/api/session`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ token: TEST_FRONT_TOKEN }),
    });
    expect(response.status).toBe(403);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
