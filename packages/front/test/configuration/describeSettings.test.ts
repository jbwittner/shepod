import { describe, expect, it } from "vitest";

import { describeSettings } from "../../src/lib/configuration.ts";

describe("describeSettings", () => {
  it("gives a line for each setting, the default ones included", () => {
    expect(describeSettings({ permissions: "all" })).toEqual([
      { label: "Provider", value: "claude" },
      { label: "Model", value: "default" },
      { label: "Effort", value: "default" },
      { label: "Steps per message", value: "no limit" },
      { label: "Permissions", value: "all" },
    ]);
    expect(
      describeSettings({ permissions: "read-only", model: "opus", effort: "high", maxTurns: 1000 }),
    ).toEqual([
      { label: "Provider", value: "claude" },
      { label: "Model", value: "opus" },
      { label: "Effort", value: "high" },
      { label: "Steps per message", value: "1,000 at most" },
      { label: "Permissions", value: "read-only" },
    ]);
  });
});
