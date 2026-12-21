import { AgentListSchema, type AgentSummary } from "@jbwittner/shepod-front-api";
import { afterEach, describe, expect, it } from "vitest";
import { type RunningCore, startCore } from "../helpers.ts";

const registry = { list: (): AgentSummary[] => [{ name: "demo", state: "offline" }] };

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("GET /api/agents", () => {
  it("lists the agents according to the front-end contract", async () => {
    core = await startCore({ registry });
    const response = await fetch(`${core.url}/api/agents`);
    expect(AgentListSchema.parse(await response.json())).toEqual({
      agents: [{ name: "demo", state: "offline" }],
    });
  });
});
