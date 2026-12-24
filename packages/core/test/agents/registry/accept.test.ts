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

  it("forgets what the agent announced before, even when its new hello names nothing", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    registry.accept("demo", fakeConnection("i1"));
    const nothing = { provider: undefined, model: undefined };
    registry.accept("demo", fakeConnection("i1", nothing));

    expect(registry.providerOf("demo")).toBeUndefined();
    expect(registry.modelsOf("demo")).toEqual([]);
  });

  it("keeps what the agent announced when it refuses another instance", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    registry.accept("demo", fakeConnection("i1"));
    registry.accept("demo", fakeConnection("i2", { provider: "codex", model: "gpt-5.5" }));

    expect(registry.providerOf("demo")).toBe("claude-code");
  });

  it("keeps the last models over a new hello of the same provider", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const first = fakeConnection("i1", { provider: "codex", models: ["gpt-5.5"] });
    registry.accept("demo", first);
    registry.release("demo", first);
    const second = fakeConnection("i2", { provider: "codex" });
    registry.accept("demo", second);

    expect(registry.modelsOf("demo")).toEqual(["gpt-5.5"]);
    expect(second.models).toEqual(["gpt-5.5"]);
  });

  it("empties the models for another provider, also once the first one comes back", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    registry.accept("demo", fakeConnection("i1", { provider: "codex", models: ["gpt-5.5"] }));
    registry.accept("demo", fakeConnection("i1"));
    registry.accept("demo", fakeConnection("i1", { provider: "codex" }));

    expect(registry.modelsOf("demo")).toEqual([]);
  });
});
