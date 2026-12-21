import { afterEach, describe, expect, it } from "vitest";

import { type RunningCore, signIn, startCore } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("DELETE /api/session", () => {
  it("signs out: answers 204 and expires the session cookie", async () => {
    core = await startCore();
    const headers = await signIn(core);
    const response = await fetch(`${core.url}/api/session`, { method: "DELETE", headers });
    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toMatch(/^shepod_session=; .*Max-Age=0/);
  });

  it("clears a stale cookie even when signed out", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/api/session`, {
      method: "DELETE",
      headers: { origin: core.url, cookie: "shepod_session=stale" },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toMatch(/^shepod_session=; /);
  });
});
