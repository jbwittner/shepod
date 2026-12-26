import { describe, expect, it } from "vitest";

import { fakeConnection, spyListener, turnStartOf, turnsUnderTest } from "../../helpers.ts";

describe("AgentTurns.acknowledge", () => {
  it("tells the agent's present connection, even about an event of a former one", () => {
    const { registry, turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const { turnId } = turn;
    turns.start("demo", turn, spyListener());
    const event = { kind: "context_lost" } as const;
    turns.receive(connection, { type: "turn_event", turnId, sequence: 1, event });
    const next = fakeConnection("i1");
    registry.accept("demo", next);
    turns.attach("demo", next, [turnId]);
    turns.acknowledge(turnId, 1);
    expect(next.send).toHaveBeenCalledExactlyOnceWith({ type: "turn_ack", turnId, sequence: 1 });
  });

  it("remembers what is stored while the agent is away", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const { turnId } = turn;
    turns.start("demo", turn, spyListener());
    const event = { kind: "context_lost" } as const;
    turns.receive(connection, { type: "turn_event", turnId, sequence: 1, event });
    expect(turns.resumable("demo", [turnId])).toEqual([{ turnId, sequence: 0 }]);
    turns.disconnect("demo", connection, false);
    turns.acknowledge(turnId, 1);
    expect(turns.resumable("demo", [turnId])).toEqual([{ turnId, sequence: 1 }]);
    turns.onModuleDestroy();
  });

  it("forgets the turn once its final event is stored, and not before", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const { turnId } = turn;
    turns.start("demo", turn, spyListener());
    const event = { kind: "completed" } as const;
    turns.receive(connection, { type: "turn_event", turnId, sequence: 1, event });
    expect(turns.resumable("demo", [turnId])).toHaveLength(1);
    turns.acknowledge(turnId, 1);
    expect(connection.send).toHaveBeenLastCalledWith({ type: "turn_ack", turnId, sequence: 1 });
    expect(turns.resumable("demo", [turnId])).toEqual([]);
  });

  it("says nothing once the core shuts down: what is not acknowledged comes back", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    turns.start("demo", turn, spyListener());
    turns.onModuleDestroy();
    turns.acknowledge(turn.turnId, 1);
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
  });
});
