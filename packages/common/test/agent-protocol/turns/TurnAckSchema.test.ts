import { describe, expect, it } from "vitest";

import { type TurnAck, TurnAckSchema } from "../../../src/index.ts";

const turnAck: TurnAck = {
  type: "turn_ack",
  turnId: "0b7f2a52-3c1d-4f6a-9a6e-2f6f2a1f9c11",
  sequence: 3,
};

describe("TurnAckSchema", () => {
  it("accepts a valid message", () => {
    expect(TurnAckSchema.parse(turnAck)).toEqual(turnAck);
  });

  it("rejects a number that no event has", () => {
    expect(TurnAckSchema.safeParse({ ...turnAck, sequence: 0 }).success).toBe(false);
    expect(TurnAckSchema.safeParse({ ...turnAck, sequence: 1.5 }).success).toBe(false);
  });

  it("rejects an unknown field", () => {
    expect(TurnAckSchema.safeParse({ ...turnAck, extra: true }).success).toBe(false);
  });
});
