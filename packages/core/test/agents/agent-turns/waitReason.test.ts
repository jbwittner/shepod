import { TURNS_PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { AgentTurns } from "../../../src/agents/agent-turns.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import {
  agentTokens,
  configurationUnderTest,
  DEFAULT_MODEL,
  defaultConfiguration,
  turnsUnderTest,
} from "../../helpers.ts";

describe("AgentTurns.waitReason", () => {
  it("gives none for an agent that can start a turn, ready or not", () => {
    expect(turnsUnderTest().turns.waitReason("demo")).toBeUndefined();
    expect(turnsUnderTest({ missing: ["HOME"] }).turns.waitReason("demo")).toBeUndefined();
  });

  it("waits for an agent that is offline, or too old", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const offline = new AgentTurns(registry, defaultConfiguration());
    expect(offline.waitReason("demo")).toBe('The agent "demo" is offline.');
    const { turns } = turnsUnderTest({ protocolVersion: TURNS_PROTOCOL_VERSION - 1 });
    expect(turns.waitReason("demo")).toBe('The agent "demo" needs an update to run turns.');
  });

  it("waits until the repository is read, but not for a configuration that is wrong", async () => {
    const { service } = configurationUnderTest("{}");
    const { turns } = turnsUnderTest({}, service);
    expect(turns.waitReason("demo")).toBe("The configuration repository has not been read yet.");
    await service.check();
    expect(turns.refusal("demo")?.code).toBe("agent_not_configured");
    expect(turns.waitReason("demo")).toBeUndefined();
  });

  it("waits for the models of Codex, only for a model chosen by the user", () => {
    const { registry, turns, connection } = turnsUnderTest({ provider: "codex" });
    expect(turns.waitReason("demo")).toBeUndefined();
    expect(turns.waitReason("demo", DEFAULT_MODEL)).toBeUndefined();
    expect(turns.waitReason("demo", "gpt-a")).toBe(
      'The agent "demo" has not given its models yet.',
    );
    const models = [{ name: "gpt-b", efforts: [] }];
    registry.update("demo", connection, { type: "agent_update", missing: [], models });
    expect(turns.waitReason("demo", "gpt-a")).toBeUndefined();
  });

  it("never waits for the models of Claude Code, which are known", () => {
    expect(turnsUnderTest().turns.waitReason("demo", "unknown-model")).toBeUndefined();
  });
});
