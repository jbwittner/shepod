import { describe, expect, it } from "vitest";

import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, fakeConnection } from "../../helpers.ts";

describe("AgentRegistry.accept", () => {
  it("refuses a second instance while the first is online", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    expect(registry.accept("demo", fakeConnection("i1")).ok).toBe(true);
    expect(registry.accept("demo", fakeConnection("i2"))).toEqual({
      ok: false,
      reason: "this agent is already connected from another instance",
    });
  });

  it("lets the same instance replace its connection, closing the old one", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const first = fakeConnection("i1");
    registry.accept("demo", first);
    expect(registry.accept("demo", fakeConnection("i1")).ok).toBe(true);
    expect(first.close).toHaveBeenCalled();
  });
});
