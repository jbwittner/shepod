import {
  API_ERROR_MESSAGE_MAX_LENGTH,
  MISSING_ITEM_MAX_LENGTH,
  MISSING_ITEMS_MAX,
  PROTOCOL_VERSION,
  TURNS_PROTOCOL_VERSION,
} from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { AgentTurns } from "../../../src/agents/agent-turns.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import {
  agentTokens,
  configurationUnderTest,
  defaultConfiguration,
  profileWithSubagent,
  turnsUnderTest,
} from "../../helpers.ts";

describe("AgentTurns.refusal", () => {
  it("accepts a turn for an agent that is online, up to date and ready", () => {
    const { turns } = turnsUnderTest();
    expect(turns.refusal("demo")).toBeUndefined();
  });

  it("refuses an agent that is offline", () => {
    const turns = new AgentTurns(
      new AgentRegistry(agentTokens({ demo: "t" })),
      defaultConfiguration(),
    );
    expect(turns.refusal("demo")).toEqual({
      code: "agent_offline",
      message: 'The agent "demo" is offline.',
    });
  });

  it("refuses an agent that speaks a version without turns, even if it misses something", () => {
    const { turns } = turnsUnderTest({
      protocolVersion: TURNS_PROTOCOL_VERSION - 1,
      missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN"],
    });
    expect(turns.refusal("demo")).toEqual({
      code: "agent_needs_update",
      message: 'The agent "demo" needs an update to run turns.',
    });
  });

  it("refuses an agent that is not ready, naming what to correct", () => {
    const { turns } = turnsUnderTest({ missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN", "HOME"] });
    expect(turns.refusal("demo")).toEqual({
      code: "agent_not_ready",
      message: 'The agent "demo" is not ready, to correct: SHEPOD_CLAUDE_OAUTH_TOKEN, HOME.',
    });
  });

  it("refuses an agent that the repository does not configure, and says why", async () => {
    const { service } = configurationUnderTest("{ other: {} }");
    await service.check();
    const { turns } = turnsUnderTest({}, service);
    expect(turns.refusal("demo")).toEqual({
      code: "agent_not_configured",
      message: 'The agent "demo" cannot be used: `shepod.yaml` does not list this agent.',
    });
  });

  it("refuses an agent whose sub-agent uses the model of another provider", async () => {
    const files = profileWithSubagent("model: gpt-5.5");
    const { service } = configurationUnderTest("{ demo: { profile: p } }", files);
    await service.check();
    const { turns } = turnsUnderTest({}, service);
    expect(turns.refusal("demo")).toEqual({
      code: "agent_not_configured",
      message:
        'The agent "demo" cannot be used: The sub-agent `code-reviewer` uses the model `gpt-5.5`, which claude-code does not have.',
    });
  });

  it("refuses an agent of the previous version, with and without a repository", async () => {
    const connection = { protocolVersion: PROTOCOL_VERSION - 1 };
    const { service } = configurationUnderTest("{ demo: { profile: base } }");
    await service.check();
    for (const configuration of [defaultConfiguration(), service]) {
      const { turns } = turnsUnderTest(connection, configuration);
      expect(turns.refusal("demo")?.code).toBe("agent_needs_update");
    }
  });

  it("cuts a message that names too much to fit an API error", () => {
    const item = "x".repeat(MISSING_ITEM_MAX_LENGTH);
    const { turns } = turnsUnderTest({
      missing: Array.from({ length: MISSING_ITEMS_MAX }, () => item),
    });
    expect(turns.refusal("demo")?.message).toHaveLength(API_ERROR_MESSAGE_MAX_LENGTH);
  });
});
