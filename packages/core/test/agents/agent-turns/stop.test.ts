import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeConnection, spyListener, turnStartOf, turnsUnderTest } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentTurns.stop", () => {
  it("asks the agent to stop a turn it runs", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    turns.start("demo", turn, spyListener());
    expect(turns.stop("demo", turn.turnId)).toBe(true);
    expect(connection.send).toHaveBeenLastCalledWith({ type: "turn_stop", turnId: turn.turnId });
  });

  it("does nothing for a turn it does not know, or that has ended", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    turns.stop("demo", turn.turnId);
    turns.start("demo", turn, spyListener());
    turns.receive(connection, {
      type: "turn_event",
      turnId: turn.turnId,
      sequence: 1,
      event: { kind: "completed" },
    });
    expect(turns.stop("demo", turn.turnId)).toBe(false);
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
  });

  it("does nothing when the turn was given to another connection than the agent's", () => {
    const { registry, turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    turns.start("demo", turn, spyListener());
    const next = fakeConnection("i1");
    registry.accept("demo", next);
    expect(turns.stop("demo", turn.turnId)).toBe(false);
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
    expect(next.send).not.toHaveBeenCalled();
  });

  it("answers false, without an error, when the stop cannot be sent", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    let isOpen = true;
    const { turns } = turnsUnderTest({
      send: () => {
        if (!isOpen) {
          throw new Error("socket not open");
        }
      },
    });
    const turn = turnStartOf();
    turns.start("demo", turn, spyListener());
    isOpen = false;
    expect(turns.stop("demo", turn.turnId)).toBe(false);
  });
});
