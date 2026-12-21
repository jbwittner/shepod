import { describe, expect, it } from "vitest";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { tokensDir } from "../../helpers.ts";

describe("AgentRegistry.knownAgents", () => {
  it("knows the agents of core_tokens/ and ignores other entries", () => {
    const registry = new AgentRegistry(tokensDir({ demo: "a", other: "b", "..data": "c" }));
    expect(registry.knownAgents()).toEqual(["demo", "other"]);
  });

  it("knows no agent when the folder is missing", () => {
    expect(new AgentRegistry("/nonexistent").knownAgents()).toEqual([]);
  });
});
