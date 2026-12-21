import { afterEach, describe, expect, it } from "vitest";

import { type RunningCore, signIn, startCore } from "../../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("SessionGuard.canActivate", () => {
  it("refuses an API route with 401 when signed out", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/api/agents`);
    expect(response.status).toBe(401);
  });

  it("lets an API route through with the session cookie", async () => {
    core = await startCore();
    const headers = await signIn(core);
    const response = await fetch(`${core.url}/api/agents`, { headers });
    expect(response.status).toBe(200);
  });

  it("refuses a forged session cookie with 401", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/api/agents`, {
      headers: { cookie: "shepod_session=1999999999.forged-signature" },
    });
    expect(response.status).toBe(401);
  });

  it("keeps the health probes open: Kubernetes sends no cookie", async () => {
    core = await startCore();
    expect((await fetch(`${core.url}/livez`)).status).toBe(200);
    expect((await fetch(`${core.url}/readyz`)).status).toBe(200);
  });

  it("refuses a write without an Origin, or from another origin, with 403 even when signed in", async () => {
    core = await startCore();
    const { cookie } = await signIn(core);
    const withoutOrigin = await fetch(`${core.url}/api/session`, {
      method: "DELETE",
      headers: { cookie },
    });
    const fromElsewhere = await fetch(`${core.url}/api/session`, {
      method: "DELETE",
      headers: { cookie, origin: "http://localhost:1" },
    });
    expect(withoutOrigin.status).toBe(403);
    expect(fromElsewhere.status).toBe(403);
  });
});
