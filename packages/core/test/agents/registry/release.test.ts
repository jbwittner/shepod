import { TURNS_PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, fakeConnection } from "../../helpers.ts";

describe("AgentRegistry.release", () => {
  it("marks the agent offline and accepts another instance afterwards", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const first = fakeConnection("i1");
    registry.accept("demo", first);
    registry.release("demo", first);
    expect(registry.list(TURNS_PROTOCOL_VERSION)[0]).toMatchObject({
      name: "demo",
      state: "offline",
    });
    expect(registry.accept("demo", fakeConnection("i2")).ok).toBe(true);
  });
});
