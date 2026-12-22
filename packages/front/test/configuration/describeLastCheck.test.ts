import { describe, expect, it } from "vitest";

import { describeLastCheck } from "../../src/lib/configuration.ts";
import { configurationOf } from "../helpers.ts";

const START = Date.parse("2026-12-22T10:00:00.000Z");

describe("describeLastCheck", () => {
  it.each([
    [0, "checked 0 s ago"],
    [20_900, "checked 20 s ago"],
    [60_000, "checked 1 min ago"],
    [3_599_000, "checked 59 min ago"],
    [7_200_000, "checked 2 h ago"],
    // The clock of the browser may be behind the core's.
    [-5_000, "checked 0 s ago"],
  ])("tells the time since the check, %d ms later", (elapsed, words) => {
    expect(describeLastCheck(configurationOf(), START + elapsed)).toBe(words);
  });

  it("says that there was none since the core started", () => {
    const configuration = configurationOf();
    delete configuration.lastCheck;
    expect(describeLastCheck(configuration, START)).toBe("not checked yet");
  });
});
