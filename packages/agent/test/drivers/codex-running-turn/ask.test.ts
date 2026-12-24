import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { CodexRequestError } from "../../../src/drivers/codex-rpc.ts";
import { benchRunningTurn, outcomeOf, settle } from "../../helpers.ts";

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

const METHOD = "thread/inject_items";
const AnswerSchema = z.object({ count: z.number() });

describe("RunningTurn.ask", () => {
  it("gives what the answer holds, or says that it cannot be read without quoting it", async () => {
    const { running, codex, paramsOf } = await benchRunningTurn();
    codex.answer(METHOD, () => ({ count: 3 }));
    expect(await running.ask(METHOD, { threadId: "one" }, AnswerSchema)).toEqual({ count: 3 });
    expect(paramsOf(METHOD)).toEqual([{ threadId: "one" }]);
    codex.answer(METHOD, () => ({ count: "secret" }));
    await expect(running.ask(METHOD, {}, AnswerSchema)).rejects.toThrow(
      `Codex gave an answer to ${METHOD} that cannot be read.`,
    );
  });

  it("throws the refusal of Codex", async () => {
    const { running, codex } = await benchRunningTurn();
    codex.answer(METHOD, () => {
      throw new CodexRequestError("", -32_600, "not now");
    });
    await expect(running.ask(METHOD, {}, AnswerSchema)).rejects.toThrow(CodexRequestError);
  });

  it("asks for nothing once the turn was asked to stop", async () => {
    const { running, stop, methods } = await benchRunningTurn();
    stop.abort();
    await expect(running.ask(METHOD, {}, AnswerSchema)).rejects.toThrow();
    expect(methods()).toEqual([]);
  });

  it("waits 30 s, and says when Codex ended instead of answering", async () => {
    const { running, codex } = await benchRunningTurn();
    codex.answer(METHOD, () => new Promise(() => {}));
    const late = outcomeOf(running.ask(METHOD, {}, AnswerSchema));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(late.error).toBe(`codex did not answer ${METHOD} in 30000 ms`);
    const lost = outcomeOf(running.ask(METHOD, {}, AnswerSchema));
    await settle();
    codex.end();
    await settle();
    expect(lost.error).toBe("Codex stopped, turn lost.");
  });
});
