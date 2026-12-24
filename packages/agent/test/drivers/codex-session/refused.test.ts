import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchSession, CHATGPT_ACCOUNT, enterTurn, settle } from "../../helpers.ts";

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

describe("CodexSession.refused", () => {
  it("asks for the account again, then for a new login when there is none", async () => {
    const { session, codex } = benchSession();
    session.start();
    await settle();
    codex.answer("account/read", () => ({ account: null }));
    session.refused();
    const turn = enterTurn(session);
    await settle();
    expect(session.missing()).toEqual([
      'new ChatGPT login, the last one was refused: run "codex login --device-auth"',
    ]);
    expect(turn.error).toContain("new ChatGPT login");
  });

  it("holds the turns until the answer, and lets them enter when the account works", async () => {
    const { session, codex } = benchSession();
    session.start();
    await settle();
    const answer = Promise.withResolvers<unknown>();
    codex.answer("account/read", () => answer.promise);
    session.refused();
    session.refused();
    const turn = enterTurn(session);
    await settle();
    expect(turn).toEqual({});
    answer.resolve(CHATGPT_ACCOUNT);
    await settle();
    expect(turn.value).toBeDefined();
  });

  it("keeps asking for a new login when another turn is refused after the answer", async () => {
    const { session, codex } = benchSession({
      answers: { "account/read": () => ({ account: null }) },
    });
    session.start();
    await settle();
    session.refused();
    expect(session.missing()).toHaveLength(1);
    await settle();
    expect(codex.requests).toHaveLength(1);
  });

  it("does nothing without Codex", () => {
    const { session, codex } = benchSession();
    session.refused();
    expect(codex.starts).toHaveLength(0);
  });
});
