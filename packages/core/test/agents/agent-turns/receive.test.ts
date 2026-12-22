import { randomUUID } from "node:crypto";

import type { TurnEvent } from "@jbwittner/shepod-common";
import { describe, expect, it, vi } from "vitest";

import { fakeConnection, spyListener, turnStartOf, turnsUnderTest } from "../../helpers.ts";

/** A turn_event of this turn carrying a piece of text. */
function textOf(turnId: string, text: string): TurnEvent {
  return { type: "turn_event", turnId, event: { kind: "text_delta", text } };
}

describe("AgentTurns.receive", () => {
  it("gives the events of a turn to its listener, in order", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    turns.receive(connection, textOf(turn.turnId, "Hel"));
    turns.receive(connection, textOf(turn.turnId, "lo"));
    expect(vi.mocked(listener.onEvent).mock.calls).toEqual([
      [{ kind: "text_delta", text: "Hel" }],
      [{ kind: "text_delta", text: "lo" }],
    ]);
  });

  it("drops an event from another connection than the turn's", () => {
    const { turns } = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    turns.receive(fakeConnection("i1"), textOf(turn.turnId, "Hello"));
    expect(listener.onEvent).not.toHaveBeenCalled();
  });

  it("drops an event about a turn it does not know", () => {
    const { turns, connection } = turnsUnderTest();
    const listener = spyListener();
    turns.start("demo", turnStartOf(), listener);
    turns.receive(connection, textOf(randomUUID(), "Hello"));
    expect(listener.onEvent).not.toHaveBeenCalled();
  });

  it("forgets a turn at its final event: nothing more reaches its listener", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    turns.receive(connection, {
      type: "turn_event",
      turnId: turn.turnId,
      event: { kind: "stopped" },
    });
    turns.receive(connection, textOf(turn.turnId, "late"));
    turns.lose(connection);
    expect(listener.onEvent).toHaveBeenCalledExactlyOnceWith({ kind: "stopped" });
    expect(listener.onLost).not.toHaveBeenCalled();
  });
});
