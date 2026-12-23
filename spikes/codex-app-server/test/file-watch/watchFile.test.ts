import {
  chmodSync,
  type FSWatcher,
  mkdtempSync,
  renameSync,
  rmSync,
  type WatchListener,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type FileHistory, type FileWatch, watchFile } from "../../file-watch.ts";
import { waitFor } from "../../wait.ts";

/** The watchers of folders that were started, in order. */
const started = vi.hoisted(() => ({ watchers: [] as FSWatcher[] }));

vi.mock(import("node:fs"), async (importOriginal) => {
  const original = await importOriginal();
  /** Watches a folder for real, and keeps the watcher. */
  function watch(path: string, listener: WatchListener<string>): FSWatcher {
    const watcher = original.watch(path, listener);
    started.watchers.push(watcher);
    return watcher;
  }
  return { ...original, watch: watch as typeof original.watch };
});

/** How long a change may take to be seen. */
const BOUNDS = { timeoutMs: 3_000, delayMs: 5 };

describe("watchFile", () => {
  let folder: string;
  let file: string;
  let watch: FileWatch;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "file-watch-"));
    file = join(folder, "auth.json");
    writeFileSync(file, "first", { mode: 0o600 });
    watch = watchFile(file);
  });

  afterEach(() => {
    watch.stop();
    chmodSync(folder, 0o700);
    rmSync(folder, { recursive: true });
  });

  /** Waits until what was seen satisfies the condition, then gives it; undefined when it never does. */
  function waitUntil(isSeen: (history: FileHistory) => boolean): Promise<FileHistory | undefined> {
    return waitFor(() => [watch.read()].find(isSeen), BOUNDS);
  }

  it("looks again and again at a file that does not change", async () => {
    const history = await waitUntil(({ looks }) => looks > 5);

    expect(history).toMatchObject({
      wasAbsent: false,
      wasEmpty: false,
      modes: ["0600"],
      writing: "none",
    });
  });

  it("sees another file take its place, without any absence", async () => {
    const next = join(folder, "next");

    const history = await waitUntil(({ writing, folderEvents }) => {
      // Again and again: macOS may miss what comes just after the start of a watch.
      writeFileSync(next, "second", { mode: 0o600 });
      renameSync(next, file);
      return writing === "replaced" && folderEvents > 0;
    });

    expect(history).toMatchObject({ wasAbsent: false, wasEmpty: false, modes: ["0600"] });
  });

  it("sees a file rewritten in place, empty at first, with another mode", async () => {
    writeFileSync(file, "");
    await waitUntil(({ wasEmpty }) => wasEmpty);
    writeFileSync(file, "second");
    chmodSync(file, 0o644);

    const history = await waitUntil(({ modes }) => modes.length > 1);

    expect(history).toMatchObject({
      wasEmpty: true,
      wasAbsent: false,
      writing: "in place",
      modes: ["0600", "0644"],
    });
  });

  it("sees a file that is absent for a while", async () => {
    rmSync(file);

    const history = await waitUntil(({ wasAbsent }) => wasAbsent);

    expect(history).toBeDefined();
  });

  it("goes on when a look fails, and counts it", async () => {
    chmodSync(folder, 0);

    const history = await waitUntil(({ failedLooks }) => failedLooks > 1);

    expect(history).toMatchObject({ wasAbsent: false, writing: "none" });
  });

  it("goes on when the watch of the folder fails, and says so", async () => {
    expect(watch.read().hasFolderFailed).toBe(false);

    started.watchers.at(-1)?.emit("error", new Error("made up"));

    const { looks } = watch.read();
    expect(watch.read().hasFolderFailed).toBe(true);
    expect(await waitUntil((history) => history.looks > looks)).toBeDefined();
  });

  it("leaves no timer behind when the folder cannot be watched", () => {
    const setTimer = vi.spyOn(globalThis, "setInterval");

    expect(() => watchFile(join(folder, "nowhere", "auth.json"))).toThrow("ENOENT");

    expect(setTimer).not.toHaveBeenCalled();
    setTimer.mockRestore();
  });

  it("looks no more once stopped", async () => {
    await waitUntil(({ looks }) => looks > 1);
    watch.stop();
    const { looks } = watch.read();

    await expect(
      waitFor(() => [watch.read()].find((history) => history.looks > looks), {
        timeoutMs: 50,
        delayMs: 5,
      }),
    ).resolves.toBeUndefined();
    expect(looks).toBeGreaterThan(1);
  });
});
