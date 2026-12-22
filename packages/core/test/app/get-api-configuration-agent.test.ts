import { AgentProfileSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { PROFILE_TEXT, startConfiguredCore, startCore, stopAfterTest } from "../helpers.ts";

describe("GET /api/configuration/agents/<name>", () => {
  it("answers the agent's profile according to the front-end contract", async () => {
    const { core, headers } = await startConfiguredCore("{ demo: { profile: p } }", {
      "p/profile.yaml": PROFILE_TEXT,
      "p/SOUL.md": "Be kind.",
    });
    const response = await fetch(`${core.url}/api/configuration/agents/demo`, { headers });

    expect(response.status).toBe(200);
    expect(AgentProfileSchema.parse(await response.json())).toMatchObject({
      name: "demo",
      settings: { model: "claude-opus-5-6" },
      soul: "Be kind.",
    });
  });

  it("answers 404 for an agent without a usable profile", async () => {
    const { core, headers } = await startConfiguredCore("{ demo: { profile: missing } }");
    for (const name of ["demo", "other", "%00"]) {
      const response = await fetch(`${core.url}/api/configuration/agents/${name}`, { headers });
      expect(response.status).toBe(404);
    }
  });

  it("answers 401 without a session", async () => {
    const core = stopAfterTest(await startCore());

    expect((await fetch(`${core.url}/api/configuration/agents/demo`)).status).toBe(401);
  });
});
