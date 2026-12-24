import { AgentProvider } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { modelWarning } from "../../src/lib/model-choice.ts";

const AGENT = { provider: AgentProvider.codex, model: "gpt-6.1-codex" };
const OTHER_MODEL = "gpt-6.1-codex-mini";
const WARNING = "Codex may replace the history with a summary when the model changes.";

describe("modelWarning", () => {
  it("warns when another model than the one of the conversation would answer", () => {
    expect(modelWarning(OTHER_MODEL, undefined, AGENT)).toBe(WARNING);
    expect(modelWarning(OTHER_MODEL, AGENT.model, AGENT)).toBe(WARNING);
    expect(modelWarning("", OTHER_MODEL, AGENT)).toBe(WARNING);
  });

  it("says nothing when the model of the conversation stays", () => {
    expect(modelWarning("", undefined, AGENT)).toBeUndefined();
    expect(modelWarning("", AGENT.model, AGENT)).toBeUndefined();
    expect(modelWarning(OTHER_MODEL, OTHER_MODEL, AGENT)).toBeUndefined();
  });

  it("says nothing for an agent that is not a Codex one", () => {
    const claude = { ...AGENT, provider: AgentProvider.claudeCode };
    expect(modelWarning(OTHER_MODEL, undefined, claude)).toBeUndefined();
    expect(modelWarning(OTHER_MODEL, undefined, { model: AGENT.model })).toBeUndefined();
    expect(modelWarning(OTHER_MODEL, undefined, undefined)).toBeUndefined();
  });

  it("says nothing for an agent without a default model", () => {
    const agent = { provider: AgentProvider.codex };
    expect(modelWarning("", OTHER_MODEL, agent)).toBeUndefined();
  });
});
