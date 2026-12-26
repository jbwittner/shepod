import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { spyListener, turnStartOf, turnsUnderTest } from "../../helpers.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AgentTurns.onModuleDestroy", () => {
  it("leaves no timer, and stops no turn: the next core goes on with them", () => {
    const { turns, connection } = turnsUnderTest();
    const turn = turnStartOf();
    turns.start("demo", turn, spyListener());
    const away = { turnId: randomUUID(), lastSequence: 0, isStopRequested: false };
    turns.follow("away", away, spyListener());
    expect(vi.getTimerCount()).toBe(1);
    turns.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
    turns.abandon("demo", turn.turnId);
    turns.start("demo", turnStartOf(), spyListener());
    expect(connection.send).toHaveBeenCalledExactlyOnceWith(turn);
  });
});
