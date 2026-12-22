import { describe, expect, it } from "vitest";

import { type TurnStop, TurnStopSchema } from "../../../src/index.ts";

const turnStop: TurnStop = { type: "turn_stop", turnId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11" };

describe("TurnStopSchema", () => {
  it("accepts a valid message", () => {
    expect(TurnStopSchema.parse(turnStop)).toEqual(turnStop);
  });

  it("rejects a turn identifier that is not a UUID", () => {
    expect(TurnStopSchema.safeParse({ ...turnStop, turnId: "1" }).success).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(TurnStopSchema.safeParse({ ...turnStop, extra: true }).success).toBe(false);
  });
});
