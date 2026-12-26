import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentTurns } from "../../../src/agents/agent-turns.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, defaultConfiguration, fakeConnection, spyListener } from "../../helpers.ts";

/** How long a turn waits for its agent. */
const RESUME_TIMEOUT_MS = 15 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AgentTurns.follow", () => {
  it("goes on with a turn of a former core: its next event is the one after the last stored", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const turns = new AgentTurns(registry, defaultConfiguration());
    const turnId = randomUUID();
    const listener = spyListener();
    turns.follow("demo", { turnId, lastSequence: 5, isStopRequested: false }, listener);
    const connection = fakeConnection("i1");
    registry.accept("demo", connection);
    turns.attach("demo", connection, [turnId]);
    const event = { kind: "context_lost" } as const;
    turns.receive(connection, { type: "turn_event", turnId, sequence: 5, event });
    turns.receive(connection, { type: "turn_event", turnId, sequence: 6, event });
    expect(listener.onEvent).toHaveBeenCalledExactlyOnceWith(event, 6);
    expect(connection.send).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("loses the turns of an agent that does not come back within 15 minutes", () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const turns = new AgentTurns(registry, defaultConfiguration());
    const listener = spyListener();
    const turn = { turnId: randomUUID(), lastSequence: 0, isStopRequested: false };
    turns.follow("demo", turn, listener);
    vi.advanceTimersByTime(RESUME_TIMEOUT_MS - 1);
    expect(listener.onLost).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(listener.onLost).toHaveBeenCalledExactlyOnceWith(
      "The agent did not come back within 15 minutes, turn lost.",
    );
    expect(turns.resumable("demo", [turn.turnId])).toEqual([]);
  });
});
