import { EventEmitter } from "node:events";
import type * as Fs from "node:fs";
import {
  type FSWatcher,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { watchLogin } from "../../../src/drivers/codex-login.ts";
import { madeUpLogin, spyOnLogs, temporaryHome, writeCodexLogin } from "../../helpers.ts";

// The real watch, which some tests replace once by one that fails.
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  return { ...fs, watch: vi.fn(fs.watch) };
});

/** When the made-up tokens expire. */
const EXPIRY_S = 1_800_000_000;

/** Between two looks at the file. */
const LOOK_INTERVAL_MS = 5_000;

/** Between two writes that wait for an event, and how many there are at most. */
const WRITE_INTERVAL_MS = 100;
const MAX_WRITES = 40;

/** The permission bits of a file's mode. */
const PERMISSIONS = 0o777;

/** The text of a login file that depends on this name. */
function loginFile(name: string): string {
  return madeUpLogin(name, EXPIRY_S).file;
}

/** Puts another file in the place of the login, as Codex does when it renews it. */
function replaceLogin(home: string, content: string): void {
  const folder = join(home, ".codex");
  const newFile = join(folder, "auth.json.new");
  writeFileSync(newFile, content);
  renameSync(newFile, join(folder, "auth.json"));
}

/** Watches the login of this home until the end of the test; gives what is called at each change. */
function startWatching(home: string): { onChange: ReturnType<typeof vi.fn>; stop: () => void } {
  const onChange = vi.fn();
  const stop = watchLogin(home, onChange);
  onTestFinished(stop);
  return { onChange, stop };
}

/**
 * Writes other logins until onChange is called, or for 4 seconds: macOS starts to
 * watch a little after it was asked, and gives no event for what comes before.
 */
async function writeUntil(
  onChange: ReturnType<typeof vi.fn>,
  write: (content: string) => void,
): Promise<void> {
  for (let attempt = 1; attempt <= MAX_WRITES && onChange.mock.calls.length === 0; attempt += 1) {
    write(loginFile(`attempt ${String(attempt)}`));
    await new Promise<void>((resolve) => {
      setTimeout(resolve, WRITE_INTERVAL_MS);
    });
  }
}

// The looks happen only when a test asks for them: without it, a change is seen by its event alone.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("watchLogin", () => {
  it("creates the folder, for the agent only", () => {
    const home = temporaryHome();
    startWatching(home);
    expect(statSync(join(home, ".codex")).mode & PERMISSIONS).toBe(0o700);
    expect(readdirSync(join(home, ".codex"))).toEqual([]);
  });

  it("tells by an event that the file was replaced", async () => {
    const home = temporaryHome();
    writeCodexLogin(home, loginFile("first"));
    const { onChange } = startWatching(home);
    await writeUntil(onChange, (content) => {
      replaceLogin(home, content);
    });
    expect(onChange).toHaveBeenCalled();
  });

  it("tells by an event that a file appeared after the start", async () => {
    const home = temporaryHome();
    const { onChange } = startWatching(home);
    await writeUntil(onChange, (content) => {
      writeCodexLogin(home, content);
    });
    expect(onChange).toHaveBeenCalled();
  });

  // From here, no event can come: the time advances without giving back control.
  it("looks every 5 seconds, and tells each change once", () => {
    const home = temporaryHome();
    const { onChange } = startWatching(home);
    replaceLogin(home, loginFile("first"));
    vi.advanceTimersByTime(LOOK_INTERVAL_MS - 1);
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(LOOK_INTERVAL_MS);
    expect(onChange).toHaveBeenCalledTimes(1);
    replaceLogin(home, loginFile("second"));
    vi.advanceTimersByTime(LOOK_INTERVAL_MS);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("says nothing of a file that was written again with the same content", () => {
    const home = temporaryHome();
    writeCodexLogin(home, loginFile("first"));
    const { onChange } = startWatching(home);
    replaceLogin(home, loginFile("first"));
    vi.advanceTimersByTime(LOOK_INTERVAL_MS);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("tells that the login disappeared, and goes on when its whole folder is replaced", () => {
    const home = temporaryHome();
    writeCodexLogin(home, loginFile("first"));
    const { onChange } = startWatching(home);
    rmSync(join(home, ".codex"), { recursive: true });
    vi.advanceTimersByTime(LOOK_INTERVAL_MS);
    expect(onChange).toHaveBeenCalledTimes(1);
    mkdirSync(join(home, ".codex"));
    writeCodexLogin(home, loginFile("second"));
    vi.advanceTimersByTime(LOOK_INTERVAL_MS);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("tells nothing once stopped, even of a change made just before", async () => {
    const home = temporaryHome();
    const { onChange, stop } = startWatching(home);
    replaceLogin(home, loginFile("first"));
    stop();
    vi.advanceTimersByTime(LOOK_INTERVAL_MS);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 200);
    });
    expect(onChange).not.toHaveBeenCalled();
  });
  it("goes on looking when the folder gives no event", () => {
    const lines = spyOnLogs();
    vi.mocked(watch).mockImplementationOnce(() => {
      throw new Error("made-up failure");
    });
    const home = temporaryHome();
    const { onChange } = startWatching(home);
    replaceLogin(home, loginFile("first"));
    vi.advanceTimersByTime(LOOK_INTERVAL_MS);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(lines()).toHaveLength(1);
  });

  it("goes on looking when the watch of the folder fails later", () => {
    const lines = spyOnLogs();
    const watcher = Object.assign(new EventEmitter(), { close: vi.fn() });
    vi.mocked(watch).mockImplementationOnce(() => watcher as unknown as FSWatcher);
    const home = temporaryHome();
    const { onChange } = startWatching(home);
    watcher.emit("error", new Error("made-up failure"));
    replaceLogin(home, loginFile("first"));
    vi.advanceTimersByTime(LOOK_INTERVAL_MS);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(lines()).toHaveLength(1);
  });
});
