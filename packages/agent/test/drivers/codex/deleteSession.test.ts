import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CodexRequestError } from "../../../src/drivers/codex-rpc.ts";
import { CodexThreads } from "../../../src/drivers/codex-threads.ts";
import {
  benchCodexDriver,
  codexDriverTurn,
  collectTurn,
  FIRST,
  outcomeOf,
  settle,
  TURN_START_DELAY_MS,
} from "../../helpers.ts";

// Only the regular looks see a change of the login: the events of the system come when they want.
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  return { ...fs, watch: () => ({ on: vi.fn(), close: vi.fn() }) };
});

const { conversationId } = FIRST;

/** How long the driver waits for Codex, in all. */
const DELETION_TIMEOUT_MS = 30_000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("CodexDriver.deleteSession", () => {
  it("deletes the thread, then forgets it, and gives its place back", async () => {
    const bench = await benchCodexDriver({ answers: { "thread/delete": () => ({}) } });
    const threads = new CodexThreads(bench.home);
    threads.write(conversationId, { threadId: "thread-1" });
    await bench.driver.deleteSession(conversationId);
    expect(bench.paramsOf("thread/delete")).toEqual([{ threadId: "thread-1" }]);
    expect(threads.read(conversationId)).toBeUndefined();
    expect(await bench.isFree()).toBe(true);
  });

  it("asks Codex for nothing when the conversation has no thread", async () => {
    const bench = await benchCodexDriver();
    await bench.driver.deleteSession(conversationId);
    expect(bench.methods()).toEqual([]);
  });

  it("takes a thread that Codex no longer has for a deleted one", async () => {
    const bench = await benchCodexDriver({
      answers: {
        "thread/delete": () => {
          throw new CodexRequestError(
            "thread/delete",
            -32_600,
            "no rollout found for thread id thread-1",
          );
        },
      },
    });
    const threads = new CodexThreads(bench.home);
    threads.write(conversationId, { threadId: "thread-1" });
    await bench.driver.deleteSession(conversationId);
    expect(threads.read(conversationId)).toBeUndefined();
  });

  it("rejects and keeps the name of the thread when Codex refuses, to try again", async () => {
    const bench = await benchCodexDriver();
    const threads = new CodexThreads(bench.home);
    threads.write(conversationId, { threadId: "thread-1" });
    await expect(bench.driver.deleteSession(conversationId)).rejects.toThrow();
    expect(threads.read(conversationId)).toEqual({ threadId: "thread-1" });
    expect(await bench.isFree()).toBe(true);
  });

  it("gives up in time without a login", async () => {
    const bench = await benchCodexDriver({
      answers: { "account/read": () => ({ account: null }) },
    });
    new CodexThreads(bench.home).write(conversationId, { threadId: "thread-1" });
    const deleted = outcomeOf(bench.driver.deleteSession(conversationId));
    await vi.advanceTimersByTimeAsync(DELETION_TIMEOUT_MS);
    expect(deleted).toHaveProperty("error");
    expect(bench.methods()).toEqual([]);
  });

  it("waits for a turn that Codex still runs, and gives up in time", async () => {
    const bench = await benchCodexDriver({ answers: { "thread/delete": () => ({}) } });
    bench.codex.answer("turn/interrupt", () => ({}));
    const turn = collectTurn(bench.driver, codexDriverTurn());
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    const deleted = outcomeOf(bench.driver.deleteSession(conversationId));
    await vi.advanceTimersByTimeAsync(DELETION_TIMEOUT_MS);
    expect(deleted).toHaveProperty("error");
    expect(bench.methods()).not.toContain("thread/delete");
    turn.controller.abort();
    await settle();
  });
});
