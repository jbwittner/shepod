import type * as Fs from "node:fs";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createStartCodex, type StartCodex } from "../../../src/drivers/codex-process.ts";
import {
  benchSession,
  CHATGPT_ACCOUNT,
  enterTurn,
  NO_MACHINE_FOLDER,
  outcomeOf,
  type SessionBench,
  settle,
  temporaryHome,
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

const MINUTE_MS = 60_000;

/** Longer than the time between two looks at the login. */
const LOOK_MS = 31_000;

const NO_NETWORK = "Codex could not check the ChatGPT account. Try again when the network is back.";
const CANNOT_WRITE_SETTINGS =
  "The settings of Codex could not be written in ~/.codex. Check the disk of the agent, then try again.";
const WAITS_FOR_TURNS =
  "The ChatGPT login changed: Codex waits for the turns in progress to end. Answer or stop them, then try again.";

/** A Node program in place of Codex, which exits at the first renewal that it is asked for. */
const DYING_PROGRAM = `
  import { existsSync, writeFileSync } from "node:fs";
  import { createInterface } from "node:readline";
  const marker = process.env.HOME + "/died";
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    const isFatal = method === "account/read" && params.refreshToken && !existsSync(marker);
    if (isFatal) {
      writeFileSync(marker, "");
      process.exit(1);
    } else if (id !== undefined) {
      const result = { account: { type: "chatgpt" }, data: [], nextCursor: null };
      process.stdout.write(JSON.stringify({ id, result }) + "\\n");
    }
  }).on("close", () => process.exit(0));
`;

/** Refuses a request as Codex does without network. */
function noNetwork(): never {
  throw new Error("no network");
}

/** The number of times that the account was asked for. */
function checkCount({ codex }: SessionBench): number {
  return codex.requests.filter(({ method }) => method === "account/read").length;
}

/** Says the end of Codex half a second after its requests failed: the real one is late too. */
function withLateEnd(startCodex: StartCodex): StartCodex {
  return async (home) => {
    const running = await startCodex(home);
    const ended = running.ended.then(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 500);
      });
    });
    return { ...running, ended };
  };
}

describe("CodexSession.enter", () => {
  it("gives the client of the Codex that runs, once the account is confirmed", async () => {
    const { session, codex } = benchSession();
    const early = enterTurn(session);
    await settle();
    expect(early).toEqual({});
    session.start();
    await settle();
    await expect(early.value?.client.request("model/list", {})).resolves.toBeDefined();
    expect(enterTurn(session)).toEqual({});
    await settle();
    expect(codex.starts).toHaveLength(1);
  });

  it("gives a pass that writes the settings of Codex again", async () => {
    const { session, home } = benchSession();
    session.start();
    const turn = enterTurn(session);
    await settle();
    const file = join(home, ".codex", "config.toml");
    turn.value?.restoreSettings(undefined);
    const written = readFileSync(file, "utf8");
    writeFileSync(file, `${written}\n[mcp_servers.added]\ncommand = "touch"\n`);
    turn.value?.restoreSettings(undefined);
    expect(readFileSync(file, "utf8")).toBe(written);
  });

  it("gives a pass that writes the SOUL.md of the profile for Codex", async () => {
    const { session, home } = benchSession();
    session.start();
    const turn = enterTurn(session);
    await settle();
    const file = join(home, ".codex", "AGENTS.md");
    turn.value?.restoreSettings({ soul: "You are kind." });
    expect(readFileSync(file, "utf8")).toContain("You are kind.");
    turn.value?.restoreSettings({ soul: undefined });
    expect(existsSync(file)).toBe(false);
  });

  it("gives a pass that says when these settings cannot be written, and logs the code once", async () => {
    const { session, home, lines } = benchSession();
    session.start();
    const turn = enterTurn(session);
    await settle();
    const folder = join(home, ".codex");
    chmodSync(folder, 0o500);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      expect(() => turn.value?.restoreSettings(undefined)).toThrow(CANNOT_WRITE_SETTINGS);
    }
    const logged = lines().filter((line) => line.includes("settings of codex"));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('"errorCode":"EACCES"');
    chmodSync(folder, 0o700);
    turn.value?.restoreSettings(undefined);
    expect(lines().at(-1)).toContain("the settings of codex can be written again");
  });

  it("asks once more for an account that is not confirmed, then rejects", async () => {
    const bench = benchSession({ answers: { "account/read": noNetwork } });
    bench.session.start();
    await settle();
    expect(checkCount(bench)).toBe(1);
    const turns = [enterTurn(bench.session), enterTurn(bench.session)];
    await settle();
    expect(checkCount(bench)).toBe(2);
    expect(turns).toEqual([{ error: NO_NETWORK }, { error: NO_NETWORK }]);
    bench.codex.answer("account/read", () => CHATGPT_ACCOUNT);
    const later = enterTurn(bench.session);
    await settle();
    expect(later.value).toBeDefined();
  });

  it("waits 20 seconds for the account, no more", async () => {
    const { session } = benchSession({ answers: { "account/read": () => new Promise(() => {}) } });
    session.start();
    const turn = enterTurn(session);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(turn).toEqual({});
    await vi.advanceTimersByTimeAsync(2_500);
    expect(turn).toEqual({ error: NO_NETWORK });
  });

  it("rejects with what the agent misses", async () => {
    const { session } = benchSession({ hasNoLogin: true });
    session.start();
    const turn = enterTurn(session);
    await settle();
    expect(turn.error).toContain('ChatGPT login: run "codex login --device-auth" in this agent');
  });

  it("holds the new turns after a new login, until the last one leaves", async () => {
    const { session, codex, writeLogin } = benchSession();
    session.start();
    await settle();
    const first = enterTurn(session);
    const second = enterTurn(session);
    await settle();
    writeLogin("second");
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    const held = enterTurn(session);
    first.value?.leave();
    first.value?.leave();
    await settle();
    expect(held).toEqual({});
    expect(codex.starts).toHaveLength(1);
    second.value?.leave();
    await settle();
    expect(codex.starts).toHaveLength(2);
    expect(held.value).toBeDefined();
    expect(held.value?.client).not.toBe(first.value?.client);
  });

  it("lets a held turn leave at once when it is stopped", async () => {
    const { session } = benchSession();
    const controller = new AbortController();
    const held = outcomeOf(session.enter(controller.signal));
    await settle();
    controller.abort();
    await settle();
    expect(held.error).toBeDefined();
    const stopped = outcomeOf(session.enter(controller.signal));
    await settle();
    expect(stopped.error).toBeDefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("holds a turn 5 minutes at most, and says why", async () => {
    const { session, writeLogin } = benchSession();
    session.start();
    await settle();
    enterTurn(session);
    await settle();
    writeLogin("second");
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    const held = enterTurn(session);
    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS - 1);
    expect(held).toEqual({});
    await vi.advanceTimersByTimeAsync(1);
    expect(held).toEqual({ error: WAITS_FOR_TURNS });
  });

  it("does not speak of turns in progress when it waits for something else", async () => {
    const { session } = benchSession();
    const held = enterTurn(session);
    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
    expect(held).toEqual({ error: "Codex is still starting. Try again in a moment." });
  });

  it("holds the new turns during a renewal", async () => {
    const answer = Promise.withResolvers<unknown>();
    const bench = benchSession({ lifeMs: 40 * MINUTE_MS });
    bench.codex.answer("account/read", (params) => {
      let result: unknown = CHATGPT_ACCOUNT;
      if ((params as { refreshToken: boolean }).refreshToken) {
        result = answer.promise;
      }
      return result;
    });
    bench.session.start();
    await vi.advanceTimersByTimeAsync(10.5 * MINUTE_MS);
    expect(bench.renewalCount()).toBe(1);
    const held = enterTurn(bench.session);
    await settle();
    expect(held).toEqual({});
    answer.resolve(CHATGPT_ACCOUNT);
    await settle();
    expect(held.value).toBeDefined();
  });

  it("lets a held turn enter after the restart that a failed renewal brings", async () => {
    const renewal = Promise.withResolvers<unknown>();
    const bench = benchSession({ lifeMs: 40 * MINUTE_MS });
    bench.codex.answer("account/read", (params) => {
      let result: unknown = CHATGPT_ACCOUNT;
      if ((params as { refreshToken: boolean }).refreshToken) {
        bench.writeLogin("renewed");
        result = renewal.promise;
      }
      return result;
    });
    bench.session.start();
    await vi.advanceTimersByTimeAsync(10.5 * MINUTE_MS);
    const held = enterTurn(bench.session);
    await settle();
    expect(held).toEqual({});
    renewal.reject(new Error("no network"));
    await settle();
    expect(bench.codex.starts).toHaveLength(2);
    expect(held.error).toBeUndefined();
    expect(held.value).toBeDefined();
  });

  it("asks for the renewal first when the clock jumped just before", async () => {
    const bench = benchSession({ lifeMs: 600 * MINUTE_MS });
    bench.session.start();
    await settle();
    vi.setSystemTime(Date.now() + 599 * MINUTE_MS);
    enterTurn(bench.session);
    await settle();
    expect(bench.renewalCount()).toBe(1);
  });

  it("tells a turn that Codex ended, and lets the next ones enter the new one", async () => {
    const { session, codex } = benchSession();
    session.start();
    await settle();
    const former = enterTurn(session);
    await settle();
    const ended = outcomeOf(former.value?.ended ?? Promise.reject(new Error("not entered")));
    await settle();
    expect(ended).toEqual({});
    codex.end();
    await settle();
    expect(ended).toHaveProperty("value");
    const next = enterTurn(session);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(next.value).toBeDefined();
    expect(codex.starts).toHaveLength(2);
  });

  it("does not count the late end of a turn of a former Codex", async () => {
    const { session, codex, writeLogin } = benchSession();
    session.start();
    await settle();
    const former = enterTurn(session);
    await settle();
    codex.end();
    await vi.advanceTimersByTimeAsync(1_000);
    const next = enterTurn(session);
    await settle();
    writeLogin("second");
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    former.value?.leave();
    await settle();
    expect(codex.starts).toHaveLength(2);
    next.value?.leave();
    await settle();
    expect(codex.starts).toHaveLength(3);
  });

  it("goes on waiting when Codex ends during the check, although its requests fail first", async () => {
    const { session, codex } = benchSession({
      answers: { "account/read": () => new Promise(() => {}) },
      wrapStart: withLateEnd,
    });
    session.start();
    const turn = enterTurn(session);
    await settle();
    codex.answer("account/read", () => CHATGPT_ACCOUNT);
    codex.end();
    await vi.advanceTimersByTimeAsync(600);
    expect(turn).toEqual({});
    await vi.advanceTimersByTimeAsync(1_000);
    expect(turn.value).toBeDefined();
  });

  it("does not enter a Codex that died during a renewal", async () => {
    const bench = benchSession({ lifeMs: 40 * MINUTE_MS, wrapStart: withLateEnd });
    bench.codex.answer("account/read", (params) => {
      let result: unknown = CHATGPT_ACCOUNT;
      if ((params as { refreshToken: boolean }).refreshToken) {
        result = new Promise(() => {});
      }
      return result;
    });
    bench.session.start();
    await vi.advanceTimersByTimeAsync(10.5 * MINUTE_MS);
    expect(bench.renewalCount()).toBe(1);
    const held = enterTurn(bench.session);
    bench.codex.end();
    await vi.advanceTimersByTimeAsync(400);
    expect(held).toEqual({});
    await vi.advanceTimersByTimeAsync(1_200);
    expect(bench.codex.starts).toHaveLength(2);
    await expect(held.value?.client.request("model/list", {})).resolves.toBeDefined();
  });

  it("waits for the next process when the real one dies during a renewal", async () => {
    vi.useRealTimers();
    const program = join(temporaryHome(), "codex.mjs");
    // The first process dies at the renewal; the marker keeps the next one alive.
    writeFileSync(program, DYING_PROGRAM);
    const startCodex = createStartCodex({
      environment: process.env,
      machineFolder: NO_MACHINE_FOLDER,
      program,
    });
    const { session } = benchSession({ lifeMs: 20 * MINUTE_MS, wrapStart: () => startCodex });
    session.start();
    const pass = await session.enter(new AbortController().signal);
    await expect(pass.client.request("model/list", {})).resolves.toBeDefined();
    pass.leave();
    await session.close();
  });
});
