import { TURNS_PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  configurationUnderTest,
  fakeConnection,
  spyListener,
  turnStartOf,
  turnsUnderTest,
} from "../../helpers.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AgentTurns.start", () => {
  it("sends the turn on the agent's connection", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    turns.start("demo", turn, spyListener());
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
  });

  it("gives the turn to an agent that is not ready, which says why it fails", () => {
    const { turns, connection } = turnsUnderTest({ missing: ["HOME"] });
    const turn = turnStartOf();
    turns.start("demo", turn, spyListener());
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
  });

  it("sends a turn whatever the configuration says by now: the turn carries its own", async () => {
    const { service } = configurationUnderTest("{}");
    await service.check();
    const { turns, connection } = turnsUnderTest({}, service);
    turns.start("demo", turnStartOf(), spyListener());
    expect(connection.send).toHaveBeenCalledTimes(1);
  });

  it("keeps a turn whose agent has just left, and says at its next connection that it had none", () => {
    vi.useFakeTimers();
    const { registry, turns, connection } = turnsUnderTest();
    registry.release("demo", connection);
    turns.disconnect("demo", connection, false);
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    expect(vi.getTimerCount()).toBe(1);
    const next = fakeConnection("i2");
    registry.accept("demo", next);
    turns.attach("demo", next, []);
    expect(listener.onNotReceived).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(listener.onLost).not.toHaveBeenCalled();
  });

  it("closes a connection that cannot take the turn, which stays for the next one", () => {
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { turns, connection } = turnsUnderTest({
      send: () => {
        throw new Error("socket not open");
      },
    });
    const listener = spyListener();
    turns.start("demo", turnStartOf(), listener);
    expect(connection.close).toHaveBeenCalledTimes(1);
    // Its agent stopped, but never had this turn.
    turns.disconnect("demo", connection, true);
    expect(listener.onLost).not.toHaveBeenCalled();
    turns.onModuleDestroy();
  });

  it("sends nothing to an agent that is too old", () => {
    vi.useFakeTimers();
    const { turns, connection } = turnsUnderTest({ protocolVersion: TURNS_PROTOCOL_VERSION - 1 });
    turns.start("demo", turnStartOf(), spyListener());
    expect(connection.send).not.toHaveBeenCalled();
    turns.onModuleDestroy();
  });
});
