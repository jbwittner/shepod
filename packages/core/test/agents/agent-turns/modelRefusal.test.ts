import { describe, expect, it } from "vitest";

import { DEFAULT_MODEL, turnsUnderTest } from "../../helpers.ts";

describe("AgentTurns.modelRefusal", () => {
  it("accepts a model that the agent offers, and its default one even outside its list", () => {
    const { registry, turns } = turnsUnderTest();
    expect(registry.modelsOf("demo")).not.toContain(DEFAULT_MODEL);
    expect(turns.modelRefusal("demo", "claude-haiku-5-5")).toBeUndefined();
    expect(turns.modelRefusal("demo", DEFAULT_MODEL)).toBeUndefined();
  });

  it("refuses a model that the agent does not offer", () => {
    const { turns } = turnsUnderTest();
    expect(turns.modelRefusal("demo", "gpt-5.5")).toEqual({
      code: "model_not_offered",
      message: 'The agent "demo" does not offer the model gpt-5.5.',
    });
  });

  it("says nothing of an agent that is offline, which refusal() already tells", () => {
    const { registry, turns, connection } = turnsUnderTest();
    registry.release("demo", connection);
    expect(turns.modelRefusal("demo", "gpt-5.5")).toBeUndefined();
  });
});
