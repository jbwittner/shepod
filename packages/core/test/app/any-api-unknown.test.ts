import { afterEach, describe, expect, it } from "vitest";

import { frontEndDir, type RunningCore, signIn, startCore, testConfig } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("any method on an unknown /api/ route", () => {
  it("answers 404 in JSON when signed in, even with a front end", async () => {
    const staticDir = frontEndDir("<html></html>");
    core = await startCore({ config: testConfig({ staticDir }) });
    const headers = await signIn(core);
    const response = await fetch(`${core.url}/api/nope`, { method: "POST", headers });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not found" });
  });

  it("answers 401 when signed out, so that it tells nothing about the API", async () => {
    core = await startCore();
    const response = await fetch(`${core.url}/api/nope`);
    expect(response.status).toBe(401);
  });
});
