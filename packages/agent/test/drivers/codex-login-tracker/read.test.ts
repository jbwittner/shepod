import { rmSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { CodexLoginTracker } from "../../../src/drivers/codex-login-tracker.ts";
import { madeUpLogin, temporaryHome, writeCodexLogin } from "../../helpers.ts";

/** When the made-up tokens expire, in seconds. */
const EXPIRY_S = 1_800_000_000;

describe("CodexLoginTracker.read", () => {
  it("counts the changes of the tokens, and keeps the former ones", () => {
    const home = temporaryHome();
    const tracker = new CodexLoginTracker(home);
    tracker.read();
    expect([tracker.login, tracker.hasFile, tracker.changeCount]).toEqual([undefined, false, 0]);
    writeCodexLogin(home, madeUpLogin("first", EXPIRY_S).file);
    tracker.read();
    tracker.read();
    expect(tracker.changeCount).toBe(1);
    writeCodexLogin(home, `${madeUpLogin("first", EXPIRY_S).file}\n`);
    tracker.read();
    expect(tracker.changeCount).toBe(1);
    writeCodexLogin(home, madeUpLogin("second", EXPIRY_S).file);
    tracker.read();
    expect(tracker.changeCount).toBe(2);
    expect(tracker.tokens).toHaveLength(6);
  });

  it("keeps the last login while the file cannot be read, and forgets it once the file is gone", () => {
    const home = temporaryHome();
    const tracker = new CodexLoginTracker(home);
    const path = writeCodexLogin(home, madeUpLogin("first", EXPIRY_S).file);
    tracker.read();
    const { login } = tracker;
    writeCodexLogin(home, "{");
    tracker.read();
    expect(tracker.login).toBe(login);
    expect(tracker.hasFile).toBe(true);
    rmSync(path);
    tracker.read();
    expect(tracker.login).toBeUndefined();
    expect(tracker.hasFile).toBe(false);
    expect(tracker.tokens).toHaveLength(3);
  });
});
