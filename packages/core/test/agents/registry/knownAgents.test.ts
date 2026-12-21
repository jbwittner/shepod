import { describe, expect, it } from "vitest";

import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens } from "../../helpers.ts";

describe("AgentRegistry.knownAgents", () => {
  it("knows the agents it was given a token for, sorted by name", () => {
    const registry = new AgentRegistry(agentTokens({ other: "b", demo: "a" }));
    expect(registry.knownAgents()).toEqual(["demo", "other"]);
  });

  it("knows no agent without tokens", () => {
    expect(new AgentRegistry(agentTokens({})).knownAgents()).toEqual([]);
  });
});
