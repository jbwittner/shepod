import type * as Fs from "node:fs";

import type { AgentEvent } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CodexRequestError } from "../../../src/drivers/codex-rpc.ts";
import {
  benchRunningTurn,
  CODEX_TURN,
  codexDelta,
  codexEnd,
  codexNaming,
  codexTurnOf,
  type FakeAppServer,
  outcomeOf,
  readQueue,
  type RunningTurnBench,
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
const INTERRUPT = "turn/interrupt";
const CLEAN = "thread/backgroundTerminals/clean";
const END = "turn/completed";

/** The time between two looks at the sub-agents that are to stop. */
const LOOK_MS = 50;

/** Codex says that this sub-agent of the turn works, in a turn of its own. */
function startSubagent(codex: FakeAppServer, child: string, parent = threadId): void {
  codex.notify("item/started", codexNaming(parent, child, `/root/${child}`));
  codex.notify("turn/started", codexTurnOf(child, `turn-${child}`));
}

/** The threads named by the requests of this method. */
function threadsOf(bench: RunningTurnBench, method: string): unknown[] {
  return bench.paramsOf(method).map((params) => params["threadId"]);
}

const STOPPED_SUBAGENT: AgentEvent = {
  kind: "text_delta",
  text: "\n\nA sub-agent was still working: Shepod stopped it with the turn.",
};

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

  it("stops the sub-agents with the turn, at any depth, and removes their commands", async () => {
    const bench = await benchRunningTurn();
    const last = outcomeOf(bench.running.converse(threadId));
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    startSubagent(bench.codex, "child");
    startSubagent(bench.codex, "inner", "child");
    await settle();
    bench.stop.abort();
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(last.value?.at(-1)).toEqual({ kind: "stopped" });
    expect(threadsOf(bench, INTERRUPT).sort()).toEqual(["child", "inner", threadId]);
    expect(threadsOf(bench, CLEAN).sort()).toEqual(["child", "inner", threadId]);
  });

  it("stops the sub-agent that goes on after the answer, and says so", async () => {
    const bench = await benchRunningTurn();
    const last = outcomeOf(bench.running.converse(threadId));
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    startSubagent(bench.codex, "child");
    bench.codex.notify(END, codexEnd("completed"));
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(threadsOf(bench, INTERRUPT)).toEqual(["child"]);
    expect(last.value?.slice(-2)).toEqual([STOPPED_SUBAGENT, { kind: "completed" }]);
  });

  it("only removes the commands of a sub-agent that has ended, and says nothing", async () => {
    const bench = await benchRunningTurn();
    const last = outcomeOf(bench.running.converse(threadId));
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    startSubagent(bench.codex, "child");
    bench.codex.notify(END, codexTurnOf("child", "turn-child", "completed"));
    bench.codex.notify(END, codexEnd("completed"));
    await settle();
    expect(last.value).toEqual([{ kind: "completed" }]);
    expect(threadsOf(bench, INTERRUPT)).toEqual([]);
    expect(threadsOf(bench, CLEAN).sort()).toEqual(["child", threadId]);
  });

  it("waits for a sub-agent that was just asked for, and stops it as it starts", async () => {
    const bench = await benchRunningTurn();
    const last = outcomeOf(bench.running.converse(threadId));
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    bench.codex.notify("item/started", codexNaming(threadId, "child", "/root/child"));
    bench.codex.notify(END, codexEnd("completed"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(last).toEqual({});
    bench.codex.notify("turn/started", codexTurnOf("child", "turn-child"));
    await vi.advanceTimersByTimeAsync(2 * LOOK_MS);
    expect(threadsOf(bench, INTERRUPT)).toEqual(["child"]);
    expect(last.value?.at(-1)).toEqual({ kind: "completed" });
  });

  it("says that a command may still run when a sub-agent does not stop", async () => {
    const bench = await benchRunningTurn();
    bench.codex.answer(INTERRUPT, () => ({}));
    const last = outcomeOf(bench.running.converse(threadId));
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    startSubagent(bench.codex, "child");
    bench.codex.notify(END, codexEnd("completed"));
    await vi.advanceTimersByTimeAsync(6_100);
    expect(last.value?.at(-1)).toEqual({
      kind: "failed",
      message: "A command of this turn may still run in the agent.",
    });
  });

  it("takes a sub-agent that Codex no longer has for one without commands", async () => {
    const bench = await benchRunningTurn();
    bench.codex.answer(CLEAN, (params) => {
      if ((params as { threadId: string }).threadId === "child") {
        throw new CodexRequestError("", -32_600, "thread not found: child");
      }
      return {};
    });
    const last = outcomeOf(bench.running.converse(threadId));
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    startSubagent(bench.codex, "child");
    bench.codex.notify(END, codexTurnOf("child", "turn-child", "completed"));
    bench.codex.notify(END, codexEnd("completed"));
    await settle();
    expect(threadsOf(bench, CLEAN)).toContain("child");
    expect(last.value).toEqual([{ kind: "completed" }]);
  });

  it("does not say that it stopped a sub-agent that had just ended by itself", async () => {
    const bench = await benchRunningTurn();
    bench.codex.answer(INTERRUPT, () => {
      bench.codex.notify(END, codexTurnOf("child", "turn-child", "completed"));
      return {};
    });
    const last = outcomeOf(bench.running.converse(threadId));
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    startSubagent(bench.codex, "child");
    bench.codex.notify(END, codexEnd("completed"));
    await vi.advanceTimersByTimeAsync(2 * LOOK_MS);
    expect(threadsOf(bench, INTERRUPT)).toEqual(["child"]);
    expect(last.value?.at(-1)).toEqual({ kind: "completed" });
    expect(last.value).not.toContainEqual(STOPPED_SUBAGENT);
  });

  it("waits once for the login before it stops a sub-agent, without counting this time", async () => {
    const bench = await benchRunningTurn();
    const renewal = Promise.withResolvers<undefined>();
    const settled = vi.spyOn(bench.session, "settled").mockReturnValue(renewal.promise);
    const last = outcomeOf(bench.running.converse(threadId));
    await vi.advanceTimersByTimeAsync(TURN_START_DELAY_MS);
    startSubagent(bench.codex, "child");
    bench.codex.notify(END, codexEnd("completed"));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(threadsOf(bench, INTERRUPT)).toEqual([]);
    bench.codex.answer(INTERRUPT, () => ({}));
    renewal.resolve(undefined);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(settled).toHaveBeenCalledTimes(1);
    expect(last).toEqual({});
    bench.codex.notify(END, codexTurnOf("child", "turn-child", "interrupted"));
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(last.value?.at(-1)).toEqual({ kind: "completed" });
  });
});
