import type { AgentSummary } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { modelOptions } from "../../src/lib/model-choice.ts";

describe("modelOptions", () => {
  it("starts with the agent's default model, then gives its other models once", () => {
    const models = ["claude-fable-5-2", "claude-opus-5-6", "claude-haiku-5-5"];
    expect(modelOptions({ model: "claude-opus-5-6", models })).toEqual([
      { value: "", label: "claude-opus-5-6 (default)" },
      { value: "claude-fable-5-2", label: "claude-fable-5-2" },
      { value: "claude-haiku-5-5", label: "claude-haiku-5-5" },
    ]);
  });

  it("offers the models of this agent only", () => {
    expect(modelOptions({ model: "gpt-6", models: ["gpt-6", "gpt-6-mini"] })).toEqual([
      { value: "", label: "gpt-6 (default)" },
      { value: "gpt-6-mini", label: "gpt-6-mini" },
    ]);
    expect(modelOptions({ model: "claude-opus-5-6", models: [] })).toEqual([
      { value: "", label: "claude-opus-5-6 (default)" },
    ]);
  });

  it("shows a default model that is not in the list, before the whole list", () => {
    expect(modelOptions({ model: "claude-opus-4-8", models: ["claude-haiku-5-5"] })).toEqual([
      { value: "", label: "claude-opus-4-8 (default)" },
      { value: "claude-haiku-5-5", label: "claude-haiku-5-5" },
    ]);
  });

  it("offers the same choices with and without a repository", () => {
    const agent: AgentSummary = {
      name: "demo",
      state: "online",
      model: "claude-opus-5-6",
      models: ["claude-opus-5-6", "claude-haiku-5-5"],
    };
    const described: AgentSummary = { ...agent, description: "Writes code" };
    const options = modelOptions(agent);
    expect(options).toHaveLength(2);
    expect(modelOptions(described)).toEqual(options);
  });

  it("offers nothing without a default model, nor without an agent", () => {
    expect(modelOptions({ models: ["claude-haiku-5-5"] })).toEqual([]);
    expect(modelOptions(undefined)).toEqual([]);
  });
});
