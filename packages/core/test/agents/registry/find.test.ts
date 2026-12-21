import { describe, expect, it } from "vitest";

import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, fakeConnection } from "../../helpers.ts";

describe("AgentRegistry.find", () => {
  it("gives the connection of an online agent", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const connection = fakeConnection("i1");
    registry.accept("demo", connection);
    expect(registry.find("demo")).toBe(connection);
  });

  it("gives nothing for an agent that is offline or unknown", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    expect(registry.find("demo")).toBeUndefined();
    expect(registry.find("other")).toBeUndefined();
  });
});
