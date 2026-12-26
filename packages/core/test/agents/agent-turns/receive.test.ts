import { randomUUID } from "node:crypto";

import type { TurnEvent } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeConnection, spyListener, turnStartOf, turnsUnderTest } from "../../helpers.ts";

/** A turn_event of this turn carrying a piece of text. */
function textOf(turnId: string, text: string, sequence: number): TurnEvent {
  return { type: "turn_event", turnId, sequence, event: { kind: "text_delta", text } };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentTurns.receive", () => {
  it("gives the events of a turn to its listener, in order, with their numbers", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    turns.receive(connection, textOf(turn.turnId, "Hel", 1));
    turns.receive(connection, textOf(turn.turnId, "lo", 2));
    expect(vi.mocked(listener.onEvent).mock.calls).toEqual([
      [{ kind: "text_delta", text: "Hel" }, 1],
      [{ kind: "text_delta", text: "lo" }, 2],
    ]);
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
  });

  it("gives an event sent twice once, though it is not stored yet", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    turns.receive(connection, textOf(turn.turnId, "Hel", 1));
    turns.receive(connection, textOf(turn.turnId, "Hel", 1));
    expect(listener.onEvent).toHaveBeenCalledTimes(1);
    expect(connection.close).not.toHaveBeenCalled();
  });

  it("closes the connection when an event is missing: the next welcome asks for it", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    turns.receive(connection, textOf(turn.turnId, "lo", 2));
    expect(listener.onEvent).not.toHaveBeenCalled();
    expect(connection.close).toHaveBeenCalledTimes(1);
  });

  it("drops an event from another connection than the turn's", () => {
    const { turns } = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    const other = fakeConnection("i1");
    turns.receive(other, textOf(turn.turnId, "Hello", 1));
    expect(listener.onEvent).not.toHaveBeenCalled();
    expect(other.send).not.toHaveBeenCalled();
  });

  it("acknowledges an event of a turn that nobody follows, so that the agent forgets it", () => {
    const { turns, connection } = turnsUnderTest();
    const turnId = randomUUID();
    turns.receive(connection, textOf(turnId, "Hello", 7));
    expect(connection.send).toHaveBeenCalledExactlyOnceWith({
      type: "turn_ack",
      turnId,
      sequence: 7,
    });
  });

  it("gives nothing more to the listener after the final event", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    turns.receive(connection, { ...textOf(turn.turnId, "", 1), event: { kind: "stopped" } });
    turns.receive(connection, textOf(turn.turnId, "late", 2));
    turns.disconnect("demo", connection, true);
    expect(listener.onEvent).toHaveBeenCalledExactlyOnceWith({ kind: "stopped" }, 1);
    expect(listener.onLost).not.toHaveBeenCalled();
  });

  it("does nothing once the core shuts down", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    turns.onModuleDestroy();
    turns.receive(connection, textOf(turn.turnId, "lo", 2));
    turns.receive(connection, textOf(randomUUID(), "Hello", 1));
    expect(connection.close).not.toHaveBeenCalled();
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
  });
});
