import { describe, expect, it } from "vitest";

import { describeSettings } from "../../src/lib/configuration.ts";

describe("describeSettings", () => {
  it("gives a line for each setting, the default ones included", () => {
    expect(
      describeSettings({
        effort: "high",
      }),
    ).toEqual([
      { label: "Effort", value: "high" },
      { label: "Steps per message", value: "no limit" },
    ]);
    expect(
      describeSettings({
        effort: "low",
        maxTurns: 1000,
      }),
    ).toEqual([
      { label: "Effort", value: "low" },
      { label: "Steps per message", value: "1,000 at most" },
    ]);
  });
});
