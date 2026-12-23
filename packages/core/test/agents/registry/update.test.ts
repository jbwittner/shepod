import type { AgentUpdate } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, fakeConnection } from "../../helpers.ts";

const NOTHING_MISSING: AgentUpdate = { type: "agent_update", missing: [] };

describe("AgentRegistry.update", () => {
  it("replaces what the agent lacks, on the same connection", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const connection = fakeConnection("i1", { missing: ["HOME"] });
    registry.accept("demo", connection);
    registry.update("demo", connection, NOTHING_MISSING);

    expect(registry.find("demo")).toBe(connection);
    expect(connection.missing).toEqual([]);
  });

  it("replaces the models the agent offers, and keeps them when it names none", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const connection = fakeConnection("i1", { provider: "codex", model: "gpt-5.5" });
    registry.accept("demo", connection);
    const models = [{ name: "gpt-5.5-mini", efforts: [] }];
    registry.update("demo", connection, { ...NOTHING_MISSING, models });
    registry.update("demo", connection, NOTHING_MISSING);

    expect(registry.modelsOf("demo")).toEqual(["gpt-5.5-mini"]);
  });

  it("ignores a connection that was replaced, or whose agent is offline", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const old = fakeConnection("i1", { missing: ["HOME"] });
    const current = fakeConnection("i1", { missing: ["HOME"] });
    registry.accept("demo", old);
    registry.accept("demo", current);
    registry.update("demo", old, NOTHING_MISSING);
    expect(current.missing).toEqual(["HOME"]);

    registry.release("demo", current);
    registry.update("demo", current, NOTHING_MISSING);
    expect(current.missing).toEqual(["HOME"]);
  });
});
