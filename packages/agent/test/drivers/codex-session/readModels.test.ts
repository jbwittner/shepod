import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchSession, outcomeOf, settle } from "../../helpers.ts";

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

/** A list of models with this only one. */
const PAGE = {
  data: [{ model: "gpt-6.3", hidden: false, supportedReasoningEfforts: [] }],
  nextCursor: null,
};

const MODELS = [{ name: "gpt-6.3", efforts: [] }];

describe("CodexSession.readModels", () => {
  it("gives the models already known, without asking again", async () => {
    const { session, codex } = benchSession({ answers: { "model/list": () => PAGE } });
    session.start();
    await settle();
    const { length } = codex.requests;
    expect(await session.readModels()).toEqual(MODELS);
    expect(codex.requests).toHaveLength(length);
  });

  it("waits for the list that is being read", async () => {
    const list = Promise.withResolvers<unknown>();
    const { session, codex } = benchSession({ answers: { "model/list": () => list.promise } });
    session.start();
    await settle();
    const { length } = codex.requests;
    const models = outcomeOf(session.readModels());
    await settle();
    expect(models).toEqual({});
    list.resolve(PAGE);
    await settle();
    expect(models).toEqual({ value: MODELS });
    expect(codex.requests).toHaveLength(length);
  });

  it("asks once more when the last read failed, and is undefined when that fails too", async () => {
    const { session, codex } = benchSession({
      answers: {
        "model/list": () => {
          throw new Error("no network");
        },
      },
    });
    session.start();
    await settle();
    expect(await session.readModels()).toBeUndefined();
    codex.answer("model/list", () => PAGE);
    expect(await session.readModels()).toEqual(MODELS);
  });

  it("is undefined without a Codex to ask", async () => {
    const { session } = benchSession();
    expect(await session.readModels()).toBeUndefined();
  });
});
