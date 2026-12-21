import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRunner, settle, turnStart } from "../../helpers.ts";

const FIRST = turnStart();
const SECOND = turnStart({ turnId: "0b6f3c1e-6a53-4c39-9a53-0d2f3b8d1c0b", text: "Next" });
const OTHER = turnStart({
  conversationId: "0b6f3c1e-6a53-4c39-9a53-0d2f3b8d1c02",
  turnId: "0b6f3c1e-6a53-4c39-9a53-0d2f3b8d1c0c",
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("TurnRunner.stopAll", () => {
  it("asks every driver to stop and sends nothing more", async () => {
    const { runner, driver, sent } = createRunner();
    runner.start(FIRST);
    runner.start(OTHER);
    await settle();
    void runner.stopAll();
    expect(driver.runs.map((run) => run.signal.aborted)).toEqual([true, true]);
    driver.runs[0]?.give({ kind: "text_delta", text: "late" });
    driver.runs[0]?.give({ kind: "completed" });
    driver.runs[0]?.end();
    driver.runs[1]?.fail(new Error("aborted"));
    await settle();
    expect(sent).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops the waiting turns: their drivers never start", async () => {
    const { runner, driver, sent } = createRunner();
    runner.start(FIRST);
    runner.start(SECOND);
    await settle();
    void runner.stopAll();
    driver.runs[0]?.end();
    await settle();
    expect(driver.runs).toHaveLength(1);
    expect(sent).toEqual([]);
  });

  it("resolves at once when nothing runs", async () => {
    const { runner } = createRunner();
    await expect(runner.stopAll()).resolves.toBeUndefined();
  });

  it("resolves once every driver has ended, one that gave its final event included", async () => {
    const { runner, driver } = createRunner();
    const onStopped = vi.fn<() => void>();
    runner.start(FIRST);
    runner.start(OTHER);
    await settle();
    driver.runs[0]?.give({ kind: "completed" });
    await settle();
    void runner.stopAll().then(onStopped);
    expect(driver.runs[0]?.signal.aborted).toBe(true);
    driver.runs[1]?.end();
    await settle();
    expect(onStopped).not.toHaveBeenCalled();
    driver.runs[0]?.end();
    await settle();
    expect(onStopped).toHaveBeenCalledTimes(1);
  });

  it("resolves after 10 s when a driver does not end, and still sends nothing", async () => {
    const { runner, sent } = createRunner();
    const onStopped = vi.fn<() => void>();
    runner.start(FIRST);
    await settle();
    void runner.stopAll().then(onStopped);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(onStopped).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
  });

  it("waits for the same drivers when called again, without giving them more time", async () => {
    const { runner, sent } = createRunner();
    const onStopped = vi.fn<() => void>();
    runner.start(FIRST);
    await settle();
    runner.stop(FIRST.turnId);
    await vi.advanceTimersByTimeAsync(4_000);
    void runner.stopAll();
    await vi.advanceTimersByTimeAsync(4_000);
    void runner.stopAll().then(onStopped);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(onStopped).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onStopped).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
  });

  it("takes new turns afterwards, once the previous driver of their conversation has ended", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    void runner.stopAll();
    runner.start(SECOND);
    await settle();
    expect(driver.runs).toHaveLength(1);
    driver.runs[0]?.end();
    await settle();
    expect(driver.runs).toHaveLength(2);
    driver.runs[1]?.give({ kind: "completed" });
    await settle();
    expect(eventsOf(FIRST)).toEqual([]);
    expect(eventsOf(SECOND)).toEqual([{ kind: "completed" }]);
  });
});
