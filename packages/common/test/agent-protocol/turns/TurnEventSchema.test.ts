import { describe, expect, it } from "vitest";

import { type TurnEvent, TurnEventSchema } from "../../../src/index.ts";

const turnEvent: TurnEvent = {
  type: "turn_event",
  turnId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11",
  sequence: 1,
  event: { kind: "completed" },
};

describe("TurnEventSchema", () => {
  it("accepts a valid message", () => {
    expect(TurnEventSchema.parse(turnEvent)).toEqual(turnEvent);
  });

  it("numbers the events from 1", () => {
    const { sequence: _sequence, ...unnumbered } = turnEvent;

    expect(TurnEventSchema.safeParse(unnumbered).success).toBe(false);
    expect(TurnEventSchema.safeParse({ ...turnEvent, sequence: 0 }).success).toBe(false);
    expect(TurnEventSchema.safeParse({ ...turnEvent, sequence: 1.5 }).success).toBe(false);
  });

  it("rejects an invalid event", () => {
    const invalid = { ...turnEvent, event: { kind: "failed" } };

    expect(TurnEventSchema.safeParse(invalid).success).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(TurnEventSchema.safeParse({ ...turnEvent, extra: true }).success).toBe(false);
  });
});
