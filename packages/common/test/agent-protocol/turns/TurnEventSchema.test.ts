import { describe, expect, it } from "vitest";

import { type TurnEvent, TurnEventSchema } from "../../../src/index.ts";

const turnEvent: TurnEvent = {
  type: "turn_event",
  turnId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11",
  event: { kind: "completed" },
};

describe("TurnEventSchema", () => {
  it("accepts a valid message", () => {
    expect(TurnEventSchema.parse(turnEvent)).toEqual(turnEvent);
  });

  it("rejects an invalid event", () => {
    const invalid = { ...turnEvent, event: { kind: "failed" } };

    expect(TurnEventSchema.safeParse(invalid).success).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(TurnEventSchema.safeParse({ ...turnEvent, extra: true }).success).toBe(false);
  });
});
