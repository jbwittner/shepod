import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRunner, FIRST, OTHER, outcomeOf, SECOND, settle } from "../../helpers.ts";

/** Time after which a driver that was asked to stop is given up. */
const GIVEN_UP_MS = 10_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("TurnRunner.endConversation", () => {
  it("stops the turns of this conversation only, and waits for the end of their driver", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    runner.start(SECOND);
    runner.start(OTHER);
    await settle();
    const ended = outcomeOf(runner.endConversation(FIRST.conversationId));
    await settle();
    expect(driver.runs.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    expect(eventsOf(SECOND)).toEqual([{ kind: "stopped" }]);
    expect(ended).toEqual({});
    driver.runs[0]?.end();
    await settle();
    expect(ended).toHaveProperty("value");
    expect(eventsOf(FIRST)).toEqual([{ kind: "stopped" }]);
    expect(eventsOf(OTHER)).toEqual([]);
  });

  it("waits for a driver that gave its final event but still writes in the folder", async () => {
    const { runner, driver } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "completed" });
    await settle();
    const ended = outcomeOf(runner.endConversation(FIRST.conversationId));
    await settle();
    expect(ended).toEqual({});
    driver.runs[0]?.end();
    await settle();
    expect(ended).toHaveProperty("value");
  });

  it("resolves when the driver is given up", async () => {
    const { runner } = createRunner();
    runner.start(FIRST);
    await settle();
    const ended = outcomeOf(runner.endConversation(FIRST.conversationId));
    await vi.advanceTimersByTimeAsync(GIVEN_UP_MS);
    expect(ended).toHaveProperty("value");
  });

  it("resolves at once when nothing runs", async () => {
    const { runner } = createRunner();
    await expect(runner.endConversation(FIRST.conversationId)).resolves.toBeUndefined();
  });
});
