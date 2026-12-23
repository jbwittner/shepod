import { describe, expect, it } from "vitest";

import { type AgentProviderValue, isModelOf } from "../../../src/index.ts";

const cases: [AgentProviderValue, string, boolean][] = [
  ["claude-code", "claude-opus-5-6", true],
  ["claude-code", "claude-opus-5-6[1m]", true],
  ["claude-code", "claude-opus-latest", false],
  ["claude-code", "opus", false],
  ["claude-code", "gpt-6.3-astra", false],
  ["codex", "gpt-6.3-astra", true],
  ["codex", "claude-opus-5-6", false],
  ["codex", "gpt-latest", false],
];

describe("isModelOf", () => {
  it.each(cases)("tells whether %s runs %s by its full name: %s", (provider, model, isOwn) => {
    expect(isModelOf(provider, model)).toBe(isOwn);
  });
});
