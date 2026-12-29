import { describe, expect, it } from "vitest";

import { turnsUnderTest } from "../../helpers.ts";

describe("AgentTurns.attachmentsRefusal", () => {
  it("accepts an agent of this version", () => {
    expect(turnsUnderTest().turns.attachmentsRefusal("demo")).toBeUndefined();
  });

  it("refuses an agent of the previous version, which would ignore the turn", () => {
    const { turns } = turnsUnderTest({ protocolVersion: 11 });
    expect(turns.refusal("demo")).toBeUndefined();
    expect(turns.attachmentsRefusal("demo")).toEqual({
      code: "agent_needs_update",
      message: "This agent is too old to receive files: update it.",
    });
  });

  it("says nothing of an agent that is offline, which refusal() already tells", () => {
    const { registry, turns, connection } = turnsUnderTest({ protocolVersion: 11 });
    registry.release("demo", connection);
    expect(turns.attachmentsRefusal("demo")).toBeUndefined();
  });
});
