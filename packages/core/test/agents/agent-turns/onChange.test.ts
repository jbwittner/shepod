import { describe, expect, it } from "vitest";

import { configurationUnderTest, turnsUnderTest } from "../../helpers.ts";

describe("AgentTurns.onChange", () => {
  it("tells every agent when another version of the configuration comes into use", async () => {
    const { service } = configurationUnderTest("{ demo: { profile: base } }");
    const { turns } = turnsUnderTest({}, service);
    const reasons: [string, string | undefined][] = [];
    turns.onChange((agent) => reasons.push([agent, turns.waitReason(agent)]));
    await service.check();
    expect(reasons).toEqual([["demo", undefined]]);
  });
});
