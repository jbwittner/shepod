import { describe, expect, it } from "vitest";

import { turnsUnderTest } from "../../helpers.ts";

describe("AgentTurns.notifyChange", () => {
  it("tells each listener the agent that changed", () => {
    const { turns } = turnsUnderTest();
    const told: string[] = [];
    turns.onChange((agent) => told.push(`first ${agent}`));
    turns.onChange((agent) => told.push(`second ${agent}`));
    turns.notifyChange("demo");
    expect(told).toEqual(["first demo", "second demo"]);
  });

  it("tells nothing once the core shuts down", () => {
    const { turns } = turnsUnderTest();
    const told: string[] = [];
    turns.onChange((agent) => told.push(agent));
    turns.onModuleDestroy();
    turns.notifyChange("demo");
    expect(told).toEqual([]);
  });
});
