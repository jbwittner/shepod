import { CLAUDE_CODE_MODELS, TURNS_PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, DEFAULT_MODEL, fakeConnection } from "../../helpers.ts";

describe("AgentRegistry.list", () => {
  it("lists every known agent, online with its version or offline", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t", other: "u" }));
    registry.accept("demo", fakeConnection("i1"));
    expect(registry.list()).toMatchObject([
      { name: "demo", state: "online", agentVersion: "0.0.0", needsUpdate: false },
      { name: "other", state: "offline" },
    ]);
  });

  it("says that an agent whose contract version takes no turn needs an update", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t", other: "u" }));
    registry.accept("demo", fakeConnection("i1", { protocolVersion: TURNS_PROTOCOL_VERSION - 1 }));
    registry.accept("other", fakeConnection("i2", { protocolVersion: TURNS_PROTOCOL_VERSION }));
    expect(registry.list()).toMatchObject([{ needsUpdate: true }, { needsUpdate: false }]);
  });

  it("gives what an online agent lacks to work", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    registry.accept("demo", fakeConnection("i1", { missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN"] }));
    expect(registry.list()).toMatchObject([
      { name: "demo", missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN"] },
    ]);
  });

  it("gives the provider and the models of an agent, even once it is offline", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const connection = fakeConnection("i1");
    registry.accept("demo", connection);
    const announced = {
      provider: "claude-code",
      model: DEFAULT_MODEL,
      models: [...CLAUDE_CODE_MODELS],
    };
    expect(registry.list()).toMatchObject([{ state: "online", ...announced }]);

    registry.release("demo", connection);
    expect(registry.list()).toMatchObject([{ state: "offline", ...announced }]);
  });

  it("gives no provider and no model for an agent that never connected", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    expect(registry.list()).toEqual([{ name: "demo", state: "offline", models: [] }]);
  });
});
