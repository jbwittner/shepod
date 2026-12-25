import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchRunningTurn, readQueue, settle } from "../../helpers.ts";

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

describe("RunningTurn.give", () => {
  it("gives the events to who reads the turn", async () => {
    const { running, queue } = await benchRunningTurn();
    const read = readQueue(queue);
    running.give([{ kind: "context_lost" }]);
    await settle();
    expect(read.events).toEqual([{ kind: "context_lost" }]);
  });
});
