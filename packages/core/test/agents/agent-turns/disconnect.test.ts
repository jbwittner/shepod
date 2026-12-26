import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeConnection, spyListener, turnStartOf, turnsUnderTest } from "../../helpers.ts";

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

describe("AgentTurns.disconnect", () => {
  it("says at once that the agent of a turn is away", () => {
    const { turns, connection } = turnsUnderTest();
    const listener = spyListener();
    turns.start("demo", turnStartOf(), listener);
    turns.disconnect("demo", connection, false);
    expect(listener.onDetached).toHaveBeenCalledTimes(1);
    turns.onModuleDestroy();
  });

  it("keeps the turns for 15 minutes, then loses each of them once", () => {
    const { registry, turns, connection } = turnsUnderTest();
    const first = spyListener();
    const second = spyListener();
    turns.start("demo", turnStartOf(), first);
    turns.start("demo", turnStartOf(), second);
    registry.release("demo", connection);
    turns.disconnect("demo", connection, false);
    vi.advanceTimersByTime(RESUME_TIMEOUT_MS - 1);
    expect(first.onLost).not.toHaveBeenCalled();
    vi.advanceTimersByTime(RESUME_TIMEOUT_MS);
    for (const { onLost } of [first, second]) {
      expect(onLost).toHaveBeenCalledExactlyOnceWith(
        "The agent did not come back within 15 minutes, turn lost.",
      );
    }
  });

  it("loses at once the turns of an agent that says it stops", () => {
    const { registry, turns, connection } = turnsUnderTest();
    const listener = spyListener();
    turns.start("demo", turnStartOf(), listener);
    registry.release("demo", connection);
    turns.disconnect("demo", connection, true);
    expect(listener.onLost).toHaveBeenCalledExactlyOnceWith("The agent stopped, turn lost.");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("changes nothing for the turns that a newer connection took", () => {
    const { registry, turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    const listener = spyListener();
    turns.start("demo", turn, listener);
    const next = fakeConnection("i1");
    registry.accept("demo", next);
    turns.attach("demo", next, [turn.turnId]);
    turns.disconnect("demo", connection, true);
    expect(vi.getTimerCount()).toBe(0);
    expect(listener.onLost).not.toHaveBeenCalled();
    expect(turns.stop("demo", turn.turnId)).toBe(true);
  });

  it("starts no timer for an agent without a turn", () => {
    const { turns, connection } = turnsUnderTest();
    turns.disconnect("demo", connection, false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("loses nothing once the core shuts down", () => {
    const { turns, connection } = turnsUnderTest();
    const listener = spyListener();
    turns.start("demo", turnStartOf(), listener);
    turns.onModuleDestroy();
    turns.disconnect("demo", connection, true);
    expect(listener.onLost).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
