import { PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, fakeConnection } from "../../helpers.ts";

describe("AgentRegistry.list", () => {
  it("lists every known agent, online with its version or offline", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t", other: "u" }));
    registry.accept("demo", fakeConnection("i1"));
    expect(registry.list()).toMatchObject([
      { name: "demo", state: "online", agentVersion: "0.0.0", needsUpdate: false },
      { name: "other", state: "offline" },
    ]);
  });

  it("says an agent of the previous contract version needs an update", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    registry.accept("demo", fakeConnection("i1", { protocolVersion: PROTOCOL_VERSION - 1 }));
    expect(registry.list()).toMatchObject([{ name: "demo", needsUpdate: true }]);
  });

  it("gives what an online agent lacks to work", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    registry.accept("demo", fakeConnection("i1", { missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN"] }));
    expect(registry.list()).toMatchObject([
      { name: "demo", missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN"] },
    ]);
  });
});
