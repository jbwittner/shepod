import type * as Fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchSession, enterTurn, settle, writeCodexLogin } from "../../helpers.ts";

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

const MINUTE_MS = 60_000;

/** An answer that never comes. */
const NEVER = (): Promise<unknown> => new Promise(() => {});

describe("CodexSession.prepareClose", () => {
  it("refuses the turns, but leaves its Codex to those in progress", async () => {
    const { codex, session } = benchSession();
    session.start();
    await settle();
    const running = enterTurn(session);
    await settle();
    session.prepareClose();
    const late = enterTurn(session);
    await settle();
    expect(late).toEqual({ error: "The agent is stopping." });
    expect(codex.starts[0]?.wasClosed()).toBe(false);
    running.value?.leave();
    await session.close();
    expect(codex.starts[0]?.wasClosed()).toBe(true);
  });

  it("does not start a Codex that ended again", async () => {
    const { codex, session } = benchSession();
    session.start();
    await settle();
    codex.end();
    await settle();
    session.prepareClose();
    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    expect(codex.starts).toHaveLength(1);
  });

  it("gives up at once a start whose login still lives long, or that has none", async () => {
    for (const hasNoLogin of [false, true]) {
      const { codex, session } = benchSession({ hasNoLogin, answers: { initialize: NEVER } });
      session.start();
      await settle();
      session.prepareClose();
      await settle();
      expect(codex.starts[0]?.wasClosed()).toBe(true);
    }
  });

  it("lets a start go on when Codex may be renewing the login", async () => {
    const { codex, session } = benchSession({
      lifeMs: 9 * MINUTE_MS,
      answers: { initialize: NEVER },
    });
    session.start();
    await settle();
    session.prepareClose();
    await settle();
    expect(codex.starts[0]?.wasClosed()).toBe(false);
  });

  it.each([
    ["does not say when it expires", JSON.stringify({ tokens: { access_token: "made-up" } })],
    ["cannot be read", "{"],
  ])("lets a start go on when the login %s", async (_, content) => {
    const { home, codex, session } = benchSession({
      hasNoLogin: true,
      answers: { initialize: NEVER },
    });
    writeCodexLogin(home, content);
    session.start();
    await settle();
    session.prepareClose();
    await settle();
    expect(codex.starts[0]?.wasClosed()).toBe(false);
  });
});
