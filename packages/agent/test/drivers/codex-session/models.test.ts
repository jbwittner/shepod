import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchSession, enterTurn, settle } from "../../helpers.ts";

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

/** Longer than the time between two looks at the login. */
const LOOK_MS = 31_000;

/** Answers a page with this only model. */
function page(model: string): unknown {
  const supportedReasoningEfforts = [{ reasoningEffort: "low" }, { reasoningEffort: "ultra" }];
  return { data: [{ model, hidden: false, supportedReasoningEfforts }], nextCursor: null };
}

describe("CodexSession.models", () => {
  it("is undefined before the first confirmed account, then gives its models", async () => {
    const { session } = benchSession({ answers: { "model/list": () => page("gpt-6.3") } });
    expect(session.models()).toBeUndefined();
    session.start();
    await settle();
    expect(session.models()).toEqual([{ name: "gpt-6.3", efforts: ["low"] }]);
  });

  it("says nothing of what the models take, which the contract does not have", async () => {
    const list = page("gpt-6.3") as { data: Record<string, unknown>[] };
    const data = list.data.map((model) => ({ ...model, inputModalities: ["text"] }));
    const { session } = benchSession({
      answers: { "model/list": () => ({ data, nextCursor: null }) },
    });
    session.start();
    await settle();
    expect(session.models()).toEqual([{ name: "gpt-6.3", efforts: ["low"] }]);
  });

  it("asks for none while the account is not confirmed", async () => {
    const { session, codex } = benchSession({ answers: { "account/read": () => ({}) } });
    session.start();
    await settle();
    expect(session.models()).toBeUndefined();
    expect(codex.requests.map(({ method }) => method)).toEqual(["account/read"]);
  });

  it("tries again while the last read failed, then stops, and never holds a turn for it", async () => {
    const { session, codex } = benchSession({
      answers: {
        "model/list": () => {
          throw new Error("no network");
        },
      },
    });
    session.start();
    await settle();
    const turn = enterTurn(session);
    await settle();
    expect(turn.value).toBeDefined();
    codex.answer("model/list", () => page("gpt-6.3"));
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(session.models()).toEqual([{ name: "gpt-6.3", efforts: ["low"] }]);
    const { length } = codex.requests;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(codex.requests).toHaveLength(length);
  });

  it("does not ask a Codex whose login is replaced", async () => {
    const { session, codex, writeLogin } = benchSession({
      answers: {
        "model/list": () => {
          throw new Error("no network");
        },
      },
    });
    session.start();
    await settle();
    enterTurn(session);
    writeLogin("second");
    const { length } = codex.requests;
    await vi.advanceTimersByTimeAsync(5 * LOOK_MS);
    expect(codex.starts).toHaveLength(1);
    expect(codex.requests).toHaveLength(length);
  });

  it("reads the list again after each confirmed account, and keeps the last one", async () => {
    const { session, codex, writeLogin } = benchSession({
      answers: { "model/list": () => page("gpt-6.3") },
    });
    session.start();
    await settle();
    codex.answer("model/list", () => {
      throw new Error("no network");
    });
    writeLogin("second");
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(codex.starts).toHaveLength(2);
    expect(session.models()).toEqual([{ name: "gpt-6.3", efforts: ["low"] }]);
    codex.answer("model/list", () => page("gpt-6.4"));
    session.refused();
    await settle();
    expect(session.models()).toEqual([{ name: "gpt-6.4", efforts: ["low"] }]);
  });

  it.each(["another-workspace", null])(
    "forgets the former list for a login of workspace %j",
    async (workspace) => {
      const { session, codex, writeLogin } = benchSession({
        answers: { "model/list": () => page("gpt-6.3") },
      });
      session.start();
      await settle();
      codex.answer("model/list", () => {
        throw new Error("no network");
      });
      writeLogin("second", undefined, workspace);
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect(codex.starts).toHaveLength(2);
      expect(session.models()).toBeUndefined();
      codex.answer("model/list", () => page("gpt-6.4"));
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect(session.models()).toEqual([{ name: "gpt-6.4", efforts: ["low"] }]);
    },
  );
});
