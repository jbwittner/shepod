import { describe, expect, it } from "vitest";

import {
  type AgentSummary,
  AgentSummarySchema,
  MISSING_ITEM_MAX_LENGTH,
  MISSING_ITEMS_MAX,
} from "../../../src/index.ts";

const agent: AgentSummary = { name: "demo", state: "online" };

describe("AgentSummarySchema", () => {
  it("accepts the names of what an agent lacks", () => {
    const notReady: AgentSummary = { ...agent, missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN"] };

    expect(AgentSummarySchema.parse(notReady)).toEqual(notReady);
  });

  it("accepts what the agent's profile says, or why it cannot be used", () => {
    const described: AgentSummary = { ...agent, description: "Java developer", model: "opus" };
    const refused: AgentSummary = { ...agent, configurationError: "`shepod.yaml` is missing" };

    expect(AgentSummarySchema.parse(described)).toEqual(described);
    expect(AgentSummarySchema.parse(refused)).toEqual(refused);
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
