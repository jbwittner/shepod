import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { spyListener, turnsUnderTest } from "../../helpers.ts";

describe("AgentTurns.resumable", () => {
  it("gives the named turns that are followed on this agent, with what is stored of them", () => {
    const { turns } = turnsUnderTest();
    const turnId = randomUUID();
    const elsewhere = randomUUID();
    const notNamed = randomUUID();
    turns.follow("demo", { turnId, lastSequence: 12, isStopRequested: false }, spyListener());
    turns.follow(
      "other",
      { turnId: elsewhere, lastSequence: 3, isStopRequested: false },
      spyListener(),
    );
    turns.follow(
      "demo",
      { turnId: notNamed, lastSequence: 4, isStopRequested: false },
      spyListener(),
    );
    const named = [turnId, elsewhere, randomUUID()];
    expect(turns.resumable("demo", named)).toEqual([{ turnId, sequence: 12 }]);
    turns.onModuleDestroy();
  });
});
