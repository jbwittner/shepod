import { AgentListSchema } from "@jbwittner/shepod-front-api";
import { afterEach, describe, expect, it } from "vitest";
import { AgentRegistry } from "../../src/agents/registry.ts";
import { type RunningCore, startCore, tokensDir } from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("GET /api/agents", () => {
  it("lists the agents according to the front-end contract", async () => {
    core = await startCore({ registry: new AgentRegistry(tokensDir({ demo: "token-demo" })) });
    const response = await fetch(`${core.url}/api/agents`);
    expect(AgentListSchema.parse(await response.json())).toEqual({
      agents: [{ name: "demo", state: "offline" }],
    });
  });
});
