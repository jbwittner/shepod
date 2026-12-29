import { describe, expect, it } from "vitest";

import {
  AGENT_MODELS_MAX,
  type AgentSummary,
  AgentSummarySchema,
  MISSING_ITEM_MAX_LENGTH,
  MISSING_ITEMS_MAX,
} from "../../../src/index.ts";

const agent: AgentSummary = { name: "demo", state: "online", models: [] };

describe("AgentSummarySchema", () => {
  it("accepts the names of what an agent lacks", () => {
    const notReady: AgentSummary = { ...agent, missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN"] };

    expect(AgentSummarySchema.parse(notReady)).toEqual(notReady);
  });

  it("accepts what the agent's profile says of it, or why it cannot be used", () => {
    const described: AgentSummary = { ...agent, description: "Java developer" };
    const refused: AgentSummary = { ...agent, configurationError: "`shepod.yaml` is missing" };

    expect(AgentSummarySchema.parse(described)).toEqual(described);
    expect(AgentSummarySchema.parse(refused)).toEqual(refused);
  });

  it("accepts the agent's provider, its default model and the models it offers", () => {
    const announced: AgentSummary = {
      ...agent,
      provider: "codex",
      model: "gpt-5.5",
      models: ["gpt-5.5", "gpt-5.5-mini"],
    };

    expect(AgentSummarySchema.parse(announced)).toEqual(announced);
    expect(AgentSummarySchema.safeParse({ ...agent, provider: "claude" }).success).toBe(false);
  });

  it("requires the list of models, and bounds it", () => {
    const full = Array.from({ length: AGENT_MODELS_MAX }, () => "gpt-5.5");

    expect(AgentSummarySchema.safeParse({ name: "demo", state: "online" }).success).toBe(false);
    expect(AgentSummarySchema.safeParse({ ...agent, models: full }).success).toBe(true);
    expect(AgentSummarySchema.safeParse({ ...agent, models: [...full, "a"] }).success).toBe(false);
  });

  it("accepts how many deletions wait for the agent, which is never negative", () => {
    const waiting: AgentSummary = { ...agent, pendingDeletions: 3 };

    expect(AgentSummarySchema.parse(waiting)).toEqual(waiting);
    expect(AgentSummarySchema.safeParse({ ...agent, pendingDeletions: -1 }).success).toBe(false);
  });

  it("bounds the number and the length of the missing names", () => {
    const longest = "a".repeat(MISSING_ITEM_MAX_LENGTH);
    const full = Array.from({ length: MISSING_ITEMS_MAX }, () => longest);

    expect(AgentSummarySchema.safeParse({ ...agent, missing: full }).success).toBe(true);
    expect(AgentSummarySchema.safeParse({ ...agent, missing: [...full, "a"] }).success).toBe(false);
    expect(AgentSummarySchema.safeParse({ ...agent, missing: [`${longest}a`] }).success).toBe(
      false,
    );
  });
});
