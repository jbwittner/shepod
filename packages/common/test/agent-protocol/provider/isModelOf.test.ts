import { describe, expect, it } from "vitest";

import { type AgentProviderValue, CLAUDE_CODE_MODELS, isModelOf } from "../../../src/index.ts";

const cases: [AgentProviderValue, string, boolean][] = [
  ["claude-code", "claude-opus-5-6", true],
  ["claude-code", "claude-opus-5-6[1m]", true],
  ["claude-code", "claude-opus-latest", false],
  ["claude-code", "claude-haiku-4-5-20251001", true],
  ["claude-code", "claude-3-5-sonnet-latest", false],
  ["claude-code", "claude-opus", false],
  ["claude-code", "claude-opus-5 --x", false],
  ["claude-code", "opus", false],
  ["claude-code", "opus[1m]", false],
  ["claude-code", "default", false],
  ["claude-code", "gpt-6.3-astra", false],
  ["codex", "gpt-6.3-astra", true],
  ["codex", "claude-opus-5-6", false],
  ["codex", "gpt-latest", false],
];

describe("isModelOf", () => {
  it.each(cases)("tells whether %s runs %s by its full name: %s", (provider, model, isOwn) => {
    expect(isModelOf(provider, model)).toBe(isOwn);
  });

  it("is true for every model that the Claude Code agents offer", () => {
    for (const model of CLAUDE_CODE_MODELS) {
      expect(isModelOf("claude-code", model)).toBe(true);
    }
  });
});
