import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { createOutbox } from "../../helpers.ts";

describe("TurnOutbox.turnsToName", () => {
  it("names the newest turns, 1,000 at most, which the contract accepts", () => {
    const { outbox } = createOutbox();
    const turnIds = Array.from({ length: 1_002 }, () => randomUUID());
    for (const turnId of turnIds) {
      outbox.open(turnId);
    }
    expect(outbox.turnsToName()).toEqual(turnIds.slice(2));
  });
});
