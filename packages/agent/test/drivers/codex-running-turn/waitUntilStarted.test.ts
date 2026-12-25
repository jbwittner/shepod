import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  benchRunningTurn,
  CODEX_TURN,
  codexEnd,
  outcomeOf,
  settle,
  TURN_START_DELAY_MS,
} from "../../helpers.ts";

// Only the regular looks see a change of the login: the events of the system come when they want.
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  return { ...fs, watch: () => ({ on: vi.fn(), close: vi.fn() }) };
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const { threadId } = CODEX_TURN;

describe("RunningTurn.waitUntilStarted", () => {
  it("tells that the turn has started, which its answer does not say", async () => {
    const { running, codex } = await benchRunningTurn();
    codex.holdTurnStarts();
    void running.converse(threadId);
    const started = outcomeOf(running.waitUntilStarted());
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    expect(started).toEqual({});
    codex.notify("turn/started", { threadId, turn: { id: CODEX_TURN.turnId } });
    await settle();
    expect(started.value).toBe(true);
    expect(await running.waitUntilStarted()).toBe(true);
    codex.notify("turn/completed", codexEnd("completed"));
    await settle();
    expect(await running.waitUntilStarted()).toBe(false);
  });

  it.each(["the turn", "Codex"])("tells that %s ended before", async (what) => {
    const { running, codex } = await benchRunningTurn();
    codex.holdTurnStarts();
    void running.converse(threadId);
    const started = outcomeOf(running.waitUntilStarted());
    await settle();
    if (what === "Codex") {
      codex.end();
    } else {
      codex.notify("turn/completed", codexEnd("completed"));
    }
    await settle();
    expect(started.value).toBe(false);
  });
});
