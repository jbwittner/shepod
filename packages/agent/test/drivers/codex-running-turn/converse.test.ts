import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CodexRequestError } from "../../../src/drivers/codex-rpc.ts";
import {
  benchRunningTurn,
  CODEX_TURN,
  codexDelta,
  codexEnd,
  outcomeOf,
  readQueue,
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

describe("RunningTurn.converse", () => {
  it("gives the events as they come, and resolves to the last ones once the thread is clean", async () => {
    const { running, queue, codex, methods } = await benchRunningTurn();
    const read = readQueue(queue);
    const last = outcomeOf(running.converse(threadId));
    await settle();
    codex.notify("item/agentMessage/delta", codexDelta("one", "Hello!"));
    await settle();
    expect(read.events).toEqual([
      { kind: "model_used", model: CODEX_TURN.model },
      { kind: "text_delta", text: "Hello!" },
    ]);
    codex.notify("turn/completed", codexEnd("completed"));
    await settle();
    expect(last.value).toEqual([{ kind: "completed" }]);
    expect(methods()).toEqual(["turn/start", "thread/backgroundTerminals/clean"]);
  });

  it("interrupts the turn that is asked to stop", async () => {
    const { running, stop, methods } = await benchRunningTurn();
    const last = outcomeOf(running.converse(threadId));
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    stop.abort();
    await settle();
    expect(last.value).toEqual([{ kind: "stopped" }]);
    expect(methods()).toEqual(["turn/start", "turn/interrupt", "thread/backgroundTerminals/clean"]);
  });

  it("throws when Codex refuses the turn, or when the turn was stopped before", async () => {
    const { running, codex, stop, methods } = await benchRunningTurn();
    codex.answer("turn/start", () => {
      throw new CodexRequestError("", -32_600, "unknown model");
    });
    await expect(running.converse(threadId)).rejects.toThrow("unknown model");
    stop.abort();
    await expect(running.converse(threadId)).rejects.toThrow();
    expect(methods()).toEqual(["turn/start"]);
  });
});
