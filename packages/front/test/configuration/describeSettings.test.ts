import { describe, expect, it } from "vitest";

import { describeSettings } from "../../src/lib/configuration.ts";

describe("describeSettings", () => {
  it("gives a line for each setting, the default ones included", () => {
    expect(
      describeSettings({
        provider: "claude",
        model: "claude-opus-5-6",
        effort: "high",
        permissions: "all",
      }),
    ).toEqual([
      { label: "Provider", value: "claude" },
      { label: "Model", value: "claude-opus-5-6" },
      { label: "Effort", value: "high" },
      { label: "Steps per message", value: "no limit" },
      { label: "Permissions", value: "all" },
    ]);
    expect(
      describeSettings({
        provider: "claude",
        model: "claude-sonnet-5-6",
        effort: "low",
        maxTurns: 1000,
        permissions: "read-only",
      }),
    ).toEqual([
      { label: "Provider", value: "claude" },
      { label: "Model", value: "claude-sonnet-5-6" },
      { label: "Effort", value: "low" },
      { label: "Steps per message", value: "1,000 at most" },
      { label: "Permissions", value: "read-only" },
    ]);
  });
});
