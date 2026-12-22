import { ConfigurationSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { signIn, startConfiguredCore, startCore, stopAfterTest } from "../helpers.ts";

describe("GET /api/configuration", () => {
  it("answers the version in use according to the front-end contract", async () => {
    const { core, headers, url } = await startConfiguredCore("{ demo: { profile: base } }");
    const response = await fetch(`${core.url}/api/configuration`, { headers });

    expect(response.status).toBe(200);
    expect(ConfigurationSchema.parse(await response.json())).toMatchObject({
      repository: { url, branch: "main" },
      version: { commit: expect.stringMatching(/^[0-9a-f]{40}$/) as string },
      agents: [{ name: "demo" }, { name: "away" }],
    });
  });

  it("answers without a repository when there is none", async () => {
    const core = stopAfterTest(await startCore());
    const response = await fetch(`${core.url}/api/configuration`, { headers: await signIn(core) });

    expect(await response.json()).toEqual({ agents: [] });
  });

  it("answers 401 without a session", async () => {
    const core = stopAfterTest(await startCore());

    expect((await fetch(`${core.url}/api/configuration`)).status).toBe(401);
  });
});
