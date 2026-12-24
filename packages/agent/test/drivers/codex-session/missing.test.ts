import type * as Fs from "node:fs";
import { chmodSync, rmSync } from "node:fs";
import { join } from "node:path";

import { MISSING_ITEM_MAX_LENGTH } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DiskLock } from "../../../src/config/disk-lock.ts";
import { CodexMachineSettingsError } from "../../../src/drivers/codex-settings.ts";
import { benchSession, CHATGPT_ACCOUNT, settle } from "../../helpers.ts";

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

const NO_LOGIN = 'ChatGPT login: run "codex login --device-auth" in this agent';
const OTHER_LOGIN = 'ChatGPT login in place of the API key: run "codex login --device-auth"';
const REFUSED_LOGIN =
  'new ChatGPT login, the last one was refused: run "codex login --device-auth"';
const DOES_NOT_START = "codex does not start: see the logs of this agent";
const NOT_STARTED = "Codex, which the agent has not started yet";
const DISK_IN_USE = "disk already in use by another instance of this agent";
const DISK_UNUSABLE = "disk of this agent: ~/.shepod cannot be used, see the logs";
const MACHINE_SETTINGS = "Codex settings of this machine to remove: /etc/codex";

describe("CodexSession.missing", () => {
  it("gives only items that the contract accepts", () => {
    const items = [
      NOT_STARTED,
      NO_LOGIN,
      OTHER_LOGIN,
      REFUSED_LOGIN,
      DOES_NOT_START,
      DISK_IN_USE,
      DISK_UNUSABLE,
      MACHINE_SETTINGS,
    ];
    for (const item of items) {
      expect(item.length).toBeLessThanOrEqual(MISSING_ITEM_MAX_LENGTH);
    }
  });

  it("is never empty before the start, even with a login", () => {
    const { session } = benchSession();
    expect(session.missing()).toEqual([NOT_STARTED]);
    session.start();
    expect(session.missing()).toEqual([]);
  });

  it("asks for a login as soon as the session starts", () => {
    const { session } = benchSession({ hasNoLogin: true });
    session.start();
    expect(session.missing()).toEqual([NO_LOGIN]);
  });

  it("says that the disk is in use, until it is free", async () => {
    const { home, session } = benchSession();
    const other = new DiskLock(home);
    other.tryLock();
    session.start();
    expect(session.missing()).toEqual([DISK_IN_USE]);
    other.release();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.missing()).toEqual([]);
  });

  it("does not name another instance when the disk refuses its folder, until it accepts it", async () => {
    const { home, session, lines } = benchSession();
    chmodSync(home, 0o500);
    session.start();
    expect(session.missing()).toEqual([DISK_UNUSABLE]);
    expect(lines().join("\n")).not.toContain("another instance");
    chmodSync(home, 0o700);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.missing()).toEqual([]);
  });

  it("asks for a login, until there is one", async () => {
    const { session, codex, writeLogin } = benchSession({
      hasNoLogin: true,
      answers: { "account/read": () => ({ account: null }) },
    });
    session.start();
    await settle();
    expect(session.missing()).toEqual([NO_LOGIN]);
    codex.answer("account/read", () => CHATGPT_ACCOUNT);
    writeLogin("first");
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(session.missing()).toEqual([]);
  });

  it("asks for a login again when the file is deleted", async () => {
    const { home, session, lines } = benchSession();
    session.start();
    await settle();
    rmSync(join(home, ".codex", "auth.json"));
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(session.missing()).toEqual([NO_LOGIN]);
    const text = lines().join("\n");
    expect(text).toContain("the ChatGPT login is gone");
    expect(text).not.toContain("the ChatGPT login changed");
  });

  it("refuses another type of login", async () => {
    const { session } = benchSession({
      answers: { "account/read": () => ({ account: { type: "apiKey" } }) },
    });
    session.start();
    await settle();
    expect(session.missing()).toEqual([OTHER_LOGIN]);
  });

  it("asks for a new login when the last one was refused, then restarts Codex for it", async () => {
    const { session, codex, writeLogin } = benchSession({
      answers: { "account/read": () => ({ account: null }) },
    });
    session.start();
    await settle();
    expect(session.missing()).toEqual([REFUSED_LOGIN]);
    codex.answer("account/read", () => CHATGPT_ACCOUNT);
    writeLogin("second");
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(session.missing()).toEqual([]);
    expect(codex.starts).toHaveLength(2);
  });

  it("misses nothing while the account is not answered, or in error", async () => {
    const { session, codex } = benchSession({
      answers: { "account/read": () => new Promise(() => {}) },
    });
    session.start();
    await settle();
    expect(session.missing()).toEqual([]);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(session.missing()).toEqual([]);
    codex.answer("account/read", () => {
      throw new Error("no network");
    });
    await vi.advanceTimersByTimeAsync(LOOK_MS);
    expect(session.missing()).toEqual([]);
  });

  it("says that Codex does not start after three ends in a minute, until it answers", async () => {
    const { session, codex } = benchSession();
    session.start();
    await settle();
    codex.end();
    await vi.advanceTimersByTimeAsync(1_000);
    codex.end();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(session.missing()).toEqual([]);
    codex.end();
    await settle();
    expect(session.missing()).toEqual([DOES_NOT_START]);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(session.missing()).toEqual([]);
  });

  it("does not say it of ends that are far apart", async () => {
    const { session, codex } = benchSession();
    session.start();
    for (let count = 0; count < 5; count += 1) {
      await vi.advanceTimersByTimeAsync(40_000);
      codex.end();
      await settle();
    }
    expect(session.missing()).toEqual([]);
  });

  it("says it too of three starts in a row that each take long to fail", async () => {
    const { session } = benchSession({ answers: { initialize: () => new Promise(() => {}) } });
    session.start();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(session.missing()).toEqual([DOES_NOT_START]);
  });

  it("names the settings of the machine, and tries every 5 seconds until they are removed", async () => {
    let hasMachineSettings = true;
    const { session, codex, lines } = benchSession({
      wrapStart: (startCodex) => async (home) => {
        if (hasMachineSettings) {
          throw new CodexMachineSettingsError("/etc/codex");
        }
        return startCodex(home);
      },
    });
    session.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(session.missing()).toEqual([MACHINE_SETTINGS]);
    expect(lines()).toHaveLength(1);
    hasMachineSettings = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.missing()).toEqual([]);
    expect(codex.starts).toHaveLength(1);
  });
});
