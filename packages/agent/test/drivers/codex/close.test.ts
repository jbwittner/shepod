import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  benchCodexDriver,
  codexDriverTurn,
  collectTurn,
  OTHER,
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

describe("CodexDriver.close", () => {
  it("stops the turns in progress, and those that wait, like any stop", async () => {
    const bench = await benchCodexDriver();
    const running = collectTurn(bench.driver, codexDriverTurn());
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    const waiting = collectTurn(bench.driver, codexDriverTurn());
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    const closed = outcomeOf(bench.driver.close());
    expect(closed).toEqual({});
    await settle();
    expect(closed).toHaveProperty("value");
    expect(running.events.at(-1)).toEqual({ kind: "stopped" });
    expect(waiting.events).toEqual([{ kind: "stopped" }]);
    expect(bench.methods()).toEqual([
      "thread/start",
      "turn/start",
      "turn/interrupt",
      "thread/backgroundTerminals/clean",
    ]);
  });

  it("does not wait for a turn that Codex has not ended after its interruption", async () => {
    const bench = await benchCodexDriver();
    bench.codex.answer("turn/interrupt", () => ({}));
    const turn = collectTurn(bench.driver, codexDriverTurn());
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    const closed = outcomeOf(bench.driver.close());
    await vi.advanceTimersByTimeAsync(5_999);
    expect(closed).toEqual({});
    await vi.advanceTimersByTimeAsync(1);
    expect(closed).toHaveProperty("value");
    expect(turn.isOver()).toBe(true);
    const again = outcomeOf(bench.driver.close());
    await settle();
    expect(again).toHaveProperty("value");
  });

  it("starts nothing afterwards, and leaves the session to its owner", async () => {
    const bench = await benchCodexDriver();
    await bench.driver.close();
    const turn = collectTurn(
      bench.driver,
      codexDriverTurn({ conversationId: OTHER.conversationId }),
    );
    await settle();
    expect(turn.events).toEqual([{ kind: "failed", message: "The agent is stopping." }]);
    expect(bench.methods()).toEqual([]);
    expect(bench.codex.starts[0]?.wasClosed()).toBe(false);
  });

  it("is harmless twice, also while the first call waits", async () => {
    const bench = await benchCodexDriver();
    collectTurn(bench.driver, codexDriverTurn());
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    const first = outcomeOf(bench.driver.close());
    const second = outcomeOf(bench.driver.close());
    await settle();
    expect(first).toHaveProperty("value");
    expect(second).toHaveProperty("value");
    await bench.driver.close();
    expect(bench.paramsOf("turn/interrupt")).toHaveLength(1);
  });
});
