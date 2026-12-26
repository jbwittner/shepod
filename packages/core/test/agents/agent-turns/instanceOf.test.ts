import { describe, expect, it } from "vitest";

import { turnsUnderTest } from "../../helpers.ts";

describe("AgentTurns.instanceOf", () => {
  it("gives the process of an agent that is online, and nothing for another one", () => {
    const { turns } = turnsUnderTest();
    expect(turns.instanceOf("demo")).toBe("i1");
    expect(turns.instanceOf("other")).toBeUndefined();
  });
});
