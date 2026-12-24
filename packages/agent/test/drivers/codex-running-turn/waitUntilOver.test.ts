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

describe("RunningTurn.waitUntilOver", () => {
  it("resolves at once for a turn that Codex does not run, or has ended", async () => {
    const { running, codex } = await benchRunningTurn();
    await running.waitUntilOver();
    const last = outcomeOf(running.converse(threadId));
    await settle();
    codex.notify("turn/completed", codexEnd("completed"));
    await settle();
    expect(last).toHaveProperty("value");
    const over = outcomeOf(running.waitUntilOver());
    await settle();
    expect(over).toHaveProperty("value");
  });

  it.each(["the turn", "Codex"])(
    "waits, after the final event, until the end of %s",
    async (what) => {
      const { running, codex, stop } = await benchRunningTurn();
      codex.answer("turn/interrupt", () => ({}));
      const last = outcomeOf(running.converse(threadId));
      await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
      stop.abort();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(last).toHaveProperty("value");
      const over = outcomeOf(running.waitUntilOver());
      await vi.advanceTimersByTimeAsync(3_600_000);
      expect(over).toEqual({});
      if (what === "Codex") {
        codex.end();
      } else {
        codex.notify("turn/completed", codexEnd("interrupted"));
      }
      await settle();
      expect(over).toHaveProperty("value");
    },
  );
});
