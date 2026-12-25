import type * as Fs from "node:fs";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { benchSession, writeCodexLogin } from "../../helpers.ts";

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

describe("CodexSession.tokens", () => {
  it("gives the tokens in use and every former one, also without a login any more", async () => {
    const { home, session, writeLogin } = benchSession({ hasNoLogin: true });
    const known: string[] = [];
    session.start();
    expect(session.tokens()).toEqual([]);
    for (const name of ["first", "second"]) {
      const { idToken, accessToken, refreshToken } = writeLogin(name);
      known.push(idToken, accessToken, refreshToken);
      await vi.advanceTimersByTimeAsync(LOOK_MS);
      expect([...session.tokens()].sort()).toEqual([...known].sort());
    }
    writeCodexLogin(home, "{");
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    rmSync(join(home, ".codex", "auth.json"));
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect([...session.tokens()].sort()).toEqual([...known].sort());
  });

  it("gives the same list as long as no token is new", () => {
    const { session } = benchSession();
    session.start();
    expect(session.tokens()).toHaveLength(3);
    expect(session.tokens()).toBe(session.tokens());
  });
});
