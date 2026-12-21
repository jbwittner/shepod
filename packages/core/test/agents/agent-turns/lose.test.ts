import { describe, expect, it } from "vitest";

import { fakeConnection, spyListener, turnStartOf, turnsUnderTest } from "../../helpers.ts";

describe("AgentTurns.lose", () => {
  it("says each turn of the connection is lost, once even if asked twice", () => {
    const { turns, connection } = turnsUnderTest();
    const first = spyListener();
    const second = spyListener();
    turns.start("demo", turnStartOf(), first);
    turns.start("demo", turnStartOf(), second);
    turns.lose(connection);
    turns.lose(connection);
    expect(first.onLost).toHaveBeenCalledTimes(1);
    expect(second.onLost).toHaveBeenCalledTimes(1);
  });

  it("leaves the turns of another connection", () => {
    const { registry, turns, connection } = turnsUnderTest();
    const old = spyListener();
    turns.start("demo", turnStartOf(), old);
    registry.accept("demo", fakeConnection("i1"));
    const recent = spyListener();
    turns.start("demo", turnStartOf(), recent);
    turns.lose(connection);
    expect(old.onLost).toHaveBeenCalledTimes(1);
    expect(recent.onLost).not.toHaveBeenCalled();
  });
});
