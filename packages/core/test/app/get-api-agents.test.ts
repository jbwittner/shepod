import { AgentListSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import { AgentRegistry } from "../../src/agents/registry.ts";
import {
  agentTokens,
  type RunningCore,
  signIn,
  startConfiguredCore,
  startCore,
} from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("GET /api/agents", () => {
  it("lists the agents according to the front-end contract", async () => {
    core = await startCore({ registry: new AgentRegistry(agentTokens({ demo: "token-demo" })) });
    const headers = await signIn(core);
    const response = await fetch(`${core.url}/api/agents`, { headers });
    expect(AgentListSchema.parse(await response.json())).toEqual({
      agents: [{ name: "demo", state: "offline" }],
    });
  });

  it("gives what the repository says of each agent, or why it cannot be used", async () => {
    const { core: configured, headers } = await startConfiguredCore("{ demo: { profile: p } }", {
      "p/profile.yaml": "description: Writes Java\nmodel: opus",
    });
    const response = await fetch(`${configured.url}/api/agents`, { headers });
    expect(AgentListSchema.parse(await response.json())).toEqual({
      agents: [
        {
          name: "away",
          state: "offline",
          configurationError: "`shepod.yaml` does not list this agent.",
        },
        { name: "demo", state: "offline", description: "Writes Java", model: "opus" },
      ],
    });
  });
});
