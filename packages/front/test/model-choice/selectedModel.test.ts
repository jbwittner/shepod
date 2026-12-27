import { describe, expect, it } from "vitest";

import { selectedModel } from "../../src/lib/model-choice.ts";

const AGENT = {
  model: "claude-opus-5-6",
  models: ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"],
};

describe("selectedModel", () => {
  it("is the default when nothing was chosen", () => {
    expect(selectedModel(undefined, undefined, AGENT)).toBe("");
  });

  it("is the one recorded with the conversation, until the user picks another", () => {
    expect(selectedModel(undefined, "claude-haiku-5-5", AGENT)).toBe("claude-haiku-5-5");
    expect(selectedModel("claude-sonnet-5-6", "claude-haiku-5-5", AGENT)).toBe("claude-sonnet-5-6");
  });

  it("is the one recorded when the one picked is no longer offered", () => {
    expect(selectedModel("claude-gone", "claude-haiku-5-5", AGENT)).toBe("claude-haiku-5-5");
  });

  it("goes back to the default when the user picks it", () => {
    expect(selectedModel("", "claude-haiku-5-5", AGENT)).toBe("");
  });

  it("is the default for a model that the agent no longer offers, or now uses by default", () => {
    const agent = { ...AGENT, models: ["claude-opus-5-6", "claude-sonnet-5-6"] };
    expect(selectedModel(undefined, "claude-haiku-5-5", agent)).toBe("");
    expect(selectedModel("claude-haiku-5-5", undefined, agent)).toBe("");
    expect(selectedModel(undefined, "claude-opus-5-6", agent)).toBe("");
  });

  it("is the default for an agent without a default model, or not known yet", () => {
    const { models } = AGENT;
    expect(selectedModel(undefined, "claude-haiku-5-5", { models })).toBe("");
    expect(selectedModel(undefined, "claude-haiku-5-5", undefined)).toBe("");
  });
});
