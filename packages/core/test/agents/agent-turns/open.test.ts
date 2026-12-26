import { describe, expect, it, vi } from "vitest";

import { AgentTurns } from "../../../src/agents/agent-turns.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, defaultConfiguration } from "../../helpers.ts";

describe("AgentTurns.open", () => {
  it("runs once what waited for the turns, in order", () => {
    const turns = new AgentTurns(new AgentRegistry(agentTokens({})), defaultConfiguration());
    const done: number[] = [];
    turns.whenOpen(() => done.push(1));
    turns.whenOpen(() => done.push(2));
    expect(done).toEqual([]);
    turns.open();
    turns.open();
    expect(done).toEqual([1, 2]);
  });

  it("runs nothing once the core shuts down", () => {
    const turns = new AgentTurns(new AgentRegistry(agentTokens({})), defaultConfiguration());
    const work = vi.fn<() => void>();
    turns.whenOpen(work);
    turns.onModuleDestroy();
    turns.open();
    expect(work).not.toHaveBeenCalled();
  });
});
