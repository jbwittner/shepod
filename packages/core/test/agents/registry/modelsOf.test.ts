import { CLAUDE_CODE_MODELS } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, fakeConnection } from "../../helpers.ts";

describe("AgentRegistry.modelsOf", () => {
  it("gives the same models for every Claude Code agent, whatever it sent", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    registry.accept("demo", fakeConnection("i1", { models: ["claude-other-1"] }));
    expect(registry.modelsOf("demo")).toEqual(CLAUDE_CODE_MODELS);
  });

  it("gives the models that a Codex agent sent, even once it is offline", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const connection = fakeConnection("i1", { provider: "codex", models: ["gpt-5.5"] });
    registry.accept("demo", connection);
    registry.release("demo", connection);
    expect(registry.modelsOf("demo")).toEqual(["gpt-5.5"]);
  });

  it("gives none without a known provider", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t", other: "u" }));
    registry.accept("demo", fakeConnection("i1", { provider: undefined, models: ["gpt-5.5"] }));
    expect(registry.modelsOf("demo")).toEqual([]);
    expect(registry.modelsOf("other")).toEqual([]);
  });
});
