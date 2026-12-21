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
});
