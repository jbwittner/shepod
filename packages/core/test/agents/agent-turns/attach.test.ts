import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentConnection } from "../../../src/agents/registry.ts";
import {
  fakeConnection,
  spyListener,
  turnStartOf,
  type TurnsUnderTest,
  turnsUnderTest,
} from "../../helpers.ts";

/** How long a turn waits for its agent. */
const RESUME_TIMEOUT_MS = 15 * 60_000;

/** An event that changes nothing for the turn. */
const EVENT = { kind: "context_lost" } as const;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Cuts the agent's connection, then connects it again from this instance, naming these turns. */
function reconnect(tested: TurnsUnderTest, instanceId: string, named: string[]): AgentConnection {
  const { registry, turns } = tested;
  const former = registry.find("demo");
  if (former !== undefined) {
    registry.release("demo", former);
    turns.disconnect("demo", former, false);
  }
  const next = fakeConnection(instanceId);
  registry.accept("demo", next);
  turns.attach("demo", next, named);
  return next;
}

describe("AgentTurns.attach", () => {
  it("goes on with a turn that the agent names, and never sends it again", () => {
    const tested = turnsUnderTest();
    const { turns, connection } = tested;
    const turn = turnStartOf();
    const { turnId } = turn;
    const listener = spyListener();
    turns.start("demo", turn, listener);
    turns.receive(connection, { type: "turn_event", turnId, sequence: 1, event: EVENT });
    const next = reconnect(tested, "i1", [turnId]);
    // Received but not stored when the welcome was sent: the agent sends it again.
    turns.receive(next, { type: "turn_event", turnId, sequence: 1, event: EVENT });
    turns.receive(next, { type: "turn_event", turnId, sequence: 2, event: EVENT });
    expect(vi.mocked(listener.onEvent).mock.calls).toEqual([
      [EVENT, 1],
      [EVENT, 2],
    ]);
    expect(next.send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(RESUME_TIMEOUT_MS);
    expect(listener.onLost).not.toHaveBeenCalled();
  });

  it("sends again the stop that was asked, until the turn ends", () => {
    const tested = turnsUnderTest();
    const { turns, connection } = tested;
    const turn = turnStartOf();
    const { turnId } = turn;
    turns.start("demo", turn, spyListener());
    turns.disconnect("demo", connection, false);
    expect(turns.stop("demo", turnId)).toBe(false);
    for (const next of [reconnect(tested, "i1", [turnId]), reconnect(tested, "i1", [turnId])]) {
      expect(next.send).toHaveBeenCalledExactlyOnceWith({ type: "turn_stop", turnId });
    }
  });

  it("sends the stop that a former core kept", () => {
    const tested = turnsUnderTest();
    const turnId = randomUUID();
    tested.turns.follow("demo", { turnId, lastSequence: 0, isStopRequested: true }, spyListener());
    const next = reconnect(tested, "i1", [turnId]);
    expect(next.send).toHaveBeenCalledExactlyOnceWith({ type: "turn_stop", turnId });
  });

  it("says that the same instance never received a turn, and sends nothing itself", () => {
    const tested = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    tested.turns.start("demo", turn, listener);
    const next = reconnect(tested, "i1", []);
    expect(next.send).not.toHaveBeenCalled();
    expect(listener.onNotReceived).toHaveBeenCalledTimes(1);
    expect(listener.onLost).not.toHaveBeenCalled();
    expect(tested.turns.resumable("demo", [turn.turnId])).toEqual([]);
  });

  it("says the same of a turn that could not be sent, whatever the instance", () => {
    const tested = turnsUnderTest({
      send: () => {
        throw new Error("socket not open");
      },
    });
    const listener = spyListener();
    tested.turns.start("demo", turnStartOf(), listener);
    reconnect(tested, "i2", []);
    expect(listener.onNotReceived).toHaveBeenCalledTimes(1);
    expect(listener.onLost).not.toHaveBeenCalled();
  });

  it("says the same of a turn that a former core gave to this instance", () => {
    const tested = turnsUnderTest();
    const listener = spyListener();
    const turn = { turnId: randomUUID(), lastSequence: 0, isStopRequested: false };
    const given = { ...turn, instanceId: "i1", startedAt: new Date() };
    tested.turns.follow("demo", given, listener);
    reconnect(tested, "i1", []);
    expect(listener.onNotReceived).toHaveBeenCalledTimes(1);
  });

  it("never gives again a turn started 15 minutes ago: the agent may have run it, then given it up", () => {
    const tested = turnsUnderTest();
    const old = spyListener();
    const recent = spyListener();
    tested.turns.start("demo", turnStartOf(), old);
    vi.advanceTimersByTime(RESUME_TIMEOUT_MS);
    tested.turns.start("demo", turnStartOf(), recent);
    reconnect(tested, "i1", []);
    expect(old.onNotReceived).not.toHaveBeenCalled();
    expect(old.onLost).toHaveBeenCalledExactlyOnceWith(
      "The agent no longer runs this turn, turn lost.",
    );
    expect(recent.onNotReceived).toHaveBeenCalledTimes(1);
  });

  it("never gives again a turn that the agent named once", () => {
    const tested = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    tested.turns.start("demo", turn, listener);
    reconnect(tested, "i1", [turn.turnId]);
    reconnect(tested, "i1", []);
    expect(listener.onNotReceived).not.toHaveBeenCalled();
    expect(listener.onLost).toHaveBeenCalledTimes(1);
  });

  it("says that an agent restarted while the core did too", () => {
    const tested = turnsUnderTest();
    const listener = spyListener();
    const turn = { turnId: randomUUID(), lastSequence: 3, isStopRequested: false };
    tested.turns.follow("demo", { ...turn, instanceId: "i1" }, listener);
    reconnect(tested, "i2", []);
    expect(listener.onLost).toHaveBeenCalledExactlyOnceWith("The agent restarted, turn lost.");
  });

  it("loses the turns of an agent that restarted, and never runs them again", () => {
    const tested = turnsUnderTest();
    const listener = spyListener();
    tested.turns.start("demo", turnStartOf(), listener);
    const next = reconnect(tested, "i2", []);
    expect(next.send).not.toHaveBeenCalled();
    expect(listener.onLost).toHaveBeenCalledExactlyOnceWith("The agent restarted, turn lost.");
  });

  it("loses a turn that the same instance reported about, then no longer names", () => {
    const tested = turnsUnderTest();
    const { turns, connection } = tested;
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    const { turnId } = turn;
    turns.receive(connection, { type: "turn_event", turnId, sequence: 1, event: EVENT });
    const next = reconnect(tested, "i1", []);
    expect(next.send).not.toHaveBeenCalled();
    expect(listener.onLost).toHaveBeenCalledExactlyOnceWith(
      "The agent no longer runs this turn, turn lost.",
    );
  });

  it("loses a turn of a former core that the agent does not name", () => {
    const tested = turnsUnderTest();
    const listener = spyListener();
    const turn = { turnId: randomUUID(), lastSequence: 0, isStopRequested: false };
    tested.turns.follow("demo", turn, listener);
    reconnect(tested, "i1", []);
    expect(listener.onLost).toHaveBeenCalledExactlyOnceWith(
      "The agent no longer runs this turn, turn lost.",
    );
  });

  it("says nothing of a turn whose final event is on its way to the store", () => {
    const tested = turnsUnderTest();
    const { turns, connection } = tested;
    const turn = turnStartOf();
    const { turnId } = turn;
    const listener = spyListener();
    turns.start("demo", turn, listener);
    const event = { kind: "completed" } as const;
    turns.receive(connection, { type: "turn_event", turnId, sequence: 1, event });
    reconnect(tested, "i2", []);
    expect(listener.onLost).not.toHaveBeenCalled();
  });

  it("leaves the turns of the other agents", () => {
    const { turns, connection } = turnsUnderTest();
    const listener = spyListener();
    const turn = { turnId: randomUUID(), lastSequence: 0, isStopRequested: false };
    turns.follow("other", turn, listener);
    turns.attach("demo", connection, [turn.turnId]);
    expect(listener.onLost).not.toHaveBeenCalled();
    turns.onModuleDestroy();
  });

  it("tells that the agent changed, once its turns are settled", () => {
    const tested = turnsUnderTest();
    const events: string[] = [];
    const listener = { ...spyListener(), onLost: (): number => events.push("lost") };
    tested.turns.start("demo", turnStartOf(), listener);
    tested.turns.onChange((agent) => events.push(agent));
    reconnect(tested, "i2", []);
    expect(events).toEqual(["lost", "demo"]);
  });
});
