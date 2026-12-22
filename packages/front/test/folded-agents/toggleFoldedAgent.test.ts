import { describe, expect, it } from "vitest";

import { toggleFoldedAgent } from "../../src/lib/folded-agents.ts";

describe("toggleFoldedAgent", () => {
  it("folds an agent whose history is shown, and leaves the others", () => {
    expect(toggleFoldedAgent(["laptop"], "demo")).toEqual(["laptop", "demo"]);
  });

  it("unfolds a folded agent, and leaves the others", () => {
    expect(toggleFoldedAgent(["laptop", "demo"], "laptop")).toEqual(["demo"]);
  });
});
