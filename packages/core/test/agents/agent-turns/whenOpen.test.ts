import { describe, expect, it, vi } from "vitest";

import { AgentTurns } from "../../../src/agents/agent-turns.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, defaultConfiguration, turnsUnderTest } from "../../helpers.ts";

describe("AgentTurns.whenOpen", () => {
  it("runs the work at once when the turns are known", () => {
    const work = vi.fn<() => void>();
    turnsUnderTest().turns.whenOpen(work);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("gives a way to cancel a work that waits", () => {
    const turns = new AgentTurns(new AgentRegistry(agentTokens({})), defaultConfiguration());
    const work = vi.fn<() => void>();
    const cancel = turns.whenOpen(work);
    cancel();
    turns.open();
    expect(work).not.toHaveBeenCalled();
  });
});
