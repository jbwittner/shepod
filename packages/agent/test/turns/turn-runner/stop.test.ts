import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import {
  askQuestion,
  createRunner,
  FIRST,
  lastQuestionId,
  QUESTION,
  SECOND,
  settle,
  THIRD,
  turnStart,
} from "../../helpers.ts";

let output: MockInstance<typeof console.log>;

/** The lines logged as errors since the test started. */
function loggedErrors(): string[] {
  const lines = output.mock.calls.map((call) => String(call[0]));
  return lines.filter((line) => line.includes('"level":"error"'));
}

beforeEach(() => {
  vi.useFakeTimers();
  output = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("TurnRunner.stop", () => {
  it("asks the driver to stop, and gives stopped once it ends without a final event", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    runner.stop(FIRST.turnId);
    await settle();
    expect(driver.runs[0]?.signal.aborted).toBe(true);
    expect(eventsOf(FIRST)).toEqual([]);
    driver.runs[0]?.end();
    await settle();
    expect(eventsOf(FIRST)).toEqual([{ kind: "stopped" }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives stopped when the driver throws after the stop, and logs only the name of the error", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    runner.stop(FIRST.turnId);
    driver.runs[0]?.fail(new RangeError("secret reason"));
    await settle();
    expect(eventsOf(FIRST)).toEqual([{ kind: "stopped" }]);
    expect(loggedErrors()).toEqual([]);
    expect(output).toHaveBeenCalledTimes(1);
    expect(output.mock.calls[0]?.[0]).toContain('"level":"info"');
    expect(output.mock.calls[0]?.[0]).toContain("RangeError");
    expect(output.mock.calls[0]?.[0]).not.toContain("secret");
  });

  it("keeps the driver's own final event when it completes although it was asked to stop", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    runner.stop(FIRST.turnId);
    driver.runs[0]?.give({ kind: "text_delta", text: "end" });
    driver.runs[0]?.give({ kind: "completed" });
    driver.runs[0]?.end();
    await settle();
    expect(eventsOf(FIRST)).toEqual([{ kind: "text_delta", text: "end" }, { kind: "completed" }]);
  });

  it("ends the wait for the files of a message, without starting the driver", async () => {
    const receive = (_id: string, _files: unknown, signal: AbortSignal): Promise<never> =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    const { runner, driver, eventsOf } = createRunner({ attachments: { receive } });
    runner.start(turnStart({ attachments: [] }));
    await settle();
    expect(eventsOf(FIRST)).toEqual([]);
    runner.stop(FIRST.turnId);
    await settle();
    expect(eventsOf(FIRST)).toEqual([{ kind: "stopped" }]);
    expect(driver.runs).toHaveLength(0);
  });

  it("does nothing for an unknown turn or a finished one, even while its driver ends", async () => {
    const { runner, driver, sent } = createRunner();
    runner.stop(FIRST.turnId);
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "completed" });
    await settle();
    runner.stop(FIRST.turnId);
    expect(driver.runs[0]?.signal.aborted).toBe(false);
    driver.runs[0]?.end();
    await settle();
    runner.stop(FIRST.turnId);
    await settle();
    expect(sent).toHaveLength(1);
  });

  it("does not touch the next turn when the one it names has just ended", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    driver.runs[0]?.give({ kind: "completed" });
    driver.runs[0]?.end();
    runner.start(SECOND);
    await settle();
    runner.stop(FIRST.turnId);
    await settle();
    expect(driver.runs[1]?.signal.aborted).toBe(false);
    expect(eventsOf(SECOND)).toEqual([]);
  });

  it("stops a waiting turn at once, whose driver never starts, and keeps the order", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    runner.stop(FIRST.turnId);
    runner.start(SECOND);
    runner.start(THIRD);
    await settle();
    runner.stop(SECOND.turnId);
    expect(eventsOf(SECOND)).toEqual([{ kind: "stopped" }]);
    await settle();
    expect(driver.runs).toHaveLength(1);
    driver.runs[0]?.end();
    await settle();
    expect(driver.runs.map((run) => run.turn.text)).toEqual(["Hello", "Last"]);
    expect(eventsOf(SECOND)).toEqual([{ kind: "stopped" }]);
  });

  it("stops a turn asked just before, whose driver never starts", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    runner.stop(FIRST.turnId);
    await settle();
    expect(eventsOf(FIRST)).toEqual([{ kind: "stopped" }]);
    expect(driver.runs).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives stopped after 10 s when the driver does not end, and lets the next turn go on", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    runner.stop(FIRST.turnId);
    runner.start(SECOND);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(eventsOf(FIRST)).toEqual([]);
    expect(driver.runs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(eventsOf(FIRST)).toEqual([{ kind: "stopped" }]);
    expect(loggedErrors()).toHaveLength(1);
    expect(loggedErrors()[0]).toContain(FIRST.turnId);
    expect(driver.runs).toHaveLength(2);
  });

  it("ignores what a driver gives after those 10 s, its error included", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    runner.stop(FIRST.turnId);
    await vi.advanceTimersByTimeAsync(10_000);
    runner.start(SECOND);
    driver.runs[0]?.give({ kind: "text_delta", text: "late" });
    driver.runs[0]?.give({ kind: "completed" });
    driver.runs[0]?.fail(new Error("late"));
    await settle();
    expect(eventsOf(FIRST)).toEqual([{ kind: "stopped" }]);
    expect(eventsOf(SECOND)).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("closes a driver given up at its next event", async () => {
    const { runner, driver } = createRunner();
    runner.start(FIRST);
    await settle();
    runner.stop(FIRST.turnId);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(driver.runs[0]?.isClosed()).toBe(false);
    driver.runs[0]?.give({ kind: "text_delta", text: "late" });
    await settle();
    expect(driver.runs[0]?.isClosed()).toBe(true);
  });

  it("does not give the driver more time when asked again", async () => {
    const { runner, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    runner.stop(FIRST.turnId);
    await vi.advanceTimersByTimeAsync(6_000);
    runner.stop(FIRST.turnId);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(eventsOf(FIRST)).toEqual([{ kind: "stopped" }]);
  });

  it("cancels the open question at once, then gives stopped once the driver ends", async () => {
    const { runner, driver, eventsOf } = createRunner();
    runner.start(FIRST);
    await settle();
    const result = askQuestion(driver.runs[0]);
    const questionId = lastQuestionId(eventsOf(FIRST));
    const closed = { kind: "question_closed", questionId, outcome: "cancelled" };
    runner.stop(FIRST.turnId);
    expect(eventsOf(FIRST).slice(1)).toEqual([closed]);
    await expect(result).resolves.toEqual({ outcome: "cancelled" });
    driver.runs[0]?.end();
    await settle();
    expect(eventsOf(FIRST).slice(1)).toEqual([closed, { kind: "stopped" }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("tells the driver of the stop before its question is cancelled", async () => {
    const abortedAtClose: (boolean | undefined)[] = [];
    const { runner, driver } = createRunner({
      send: ({ event }) => {
        if (event.kind === "question_closed") {
          abortedAtClose.push(driver.runs[0]?.signal.aborted);
        }
      },
    });
    runner.start(FIRST);
    await settle();
    // With a signal of its own, only the runner can close the question.
    void driver.runs[0]?.turn.ask?.([QUESTION], new AbortController().signal);
    runner.stop(FIRST.turnId);
    expect(abortedAtClose).toEqual([true]);
  });
});
