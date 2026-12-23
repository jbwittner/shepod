import { describe, expect, it } from "vitest";

import { type AgentProviderValue, isModelOfAnother } from "../../../src/index.ts";

const cases: [AgentProviderValue, string, boolean][] = [
  ["claude-code", "gpt-5.5", true],
  ["claude-code", "claude-opus-5-6", false],
  ["claude-code", "opus", false],
  ["codex", "claude-opus-5-6", true],
  ["codex", "gpt-5.5", false],
  ["codex", "opus", false],
];

describe("isModelOfAnother", () => {
  it.each(cases)("tells whether, for %s, %s is another's: %s", (provider, model, isAnother) => {
    expect(isModelOfAnother(provider, model)).toBe(isAnother);
  });
});
