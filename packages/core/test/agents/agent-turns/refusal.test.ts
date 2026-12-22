import {
  API_ERROR_MESSAGE_MAX_LENGTH,
  MISSING_ITEM_MAX_LENGTH,
  MISSING_ITEMS_MAX,
  TURNS_PROTOCOL_VERSION,
} from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { AgentTurns } from "../../../src/agents/agent-turns.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, turnsUnderTest } from "../../helpers.ts";

describe("AgentTurns.refusal", () => {
  it("accepts a turn for an agent that is online, up to date and ready", () => {
    const { turns } = turnsUnderTest();
    expect(turns.refusal("demo")).toBeUndefined();
  });

  it("refuses an agent that is offline", () => {
    const turns = new AgentTurns(new AgentRegistry(agentTokens({ demo: "t" })));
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

  it("refuses an agent that is not ready, naming what it misses", () => {
    const { turns } = turnsUnderTest({ missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN", "HOME"] });
    expect(turns.refusal("demo")).toEqual({
      code: "agent_not_ready",
      message: 'The agent "demo" is not ready, it misses: SHEPOD_CLAUDE_OAUTH_TOKEN, HOME.',
    });
  });

  it("cuts a message that names too much to fit an API error", () => {
    const item = "x".repeat(MISSING_ITEM_MAX_LENGTH);
    const { turns } = turnsUnderTest({
      missing: Array.from({ length: MISSING_ITEMS_MAX }, () => item),
    });
    expect(turns.refusal("demo")?.message).toHaveLength(API_ERROR_MESSAGE_MAX_LENGTH);
  });
});
