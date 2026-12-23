import { describe, expect, it } from "vitest";

import { remainingTime } from "../../src/lib/remaining-time.ts";

const NOW = Date.parse("2026-12-21T10:00:00.000Z");

describe("remainingTime", () => {
  it.each([
    [299_000, "4:59"],
    [7_000, "0:07"],
    [3_600_000, "1:00:00"],
    [3_599_000, "59:59"],
    [86_400_000, "24:00:00"],
    [400, "0:01"],
    [0, "0:00"],
    [-5_000, "0:00"],
  ])("writes %i ms left as %s", (left, expected) => {
    expect(remainingTime(NOW + left, NOW)).toBe(expected);
  });
});
