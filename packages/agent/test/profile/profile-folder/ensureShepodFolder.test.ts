import { existsSync, lstatSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ensureShepodFolder } from "../../../src/profile/profile-folder.ts";
import { spyOnLogs, temporaryHome } from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ensureShepodFolder", () => {
  it("makes the folder when nothing is there, and gives its path", () => {
    const home = temporaryHome();

    expect(ensureShepodFolder(home)).toBe(join(home, ".shepod"));
    expect(lstatSync(join(home, ".shepod")).isDirectory()).toBe(true);
  });

  it("keeps what a real folder holds", () => {
    const home = temporaryHome();
    mkdirSync(join(home, ".shepod"));
    writeFileSync(join(home, ".shepod/agent.lock"), "");

    ensureShepodFolder(home);

    expect(existsSync(join(home, ".shepod/agent.lock"))).toBe(true);
  });

  it("replaces a link by a real folder, and leaves alone what the link names", () => {
    const home = temporaryHome();
    const outside = join(home, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "mine.txt"), "mine");
    symlinkSync(outside, join(home, ".shepod"));

    ensureShepodFolder(home);

    expect(lstatSync(join(home, ".shepod")).isDirectory()).toBe(true);
    expect(readdirSync(join(home, ".shepod"))).toEqual([]);
    expect(readdirSync(outside)).toEqual(["mine.txt"]);
  });

  it("says once that it replaced a link, without the path that the link names", () => {
    const lines = spyOnLogs();
    const home = temporaryHome();
    symlinkSync(join(home, "outside"), join(home, ".shepod"));

    ensureShepodFolder(home);
    ensureShepodFolder(home);

    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('"level":"warn"');
    expect(lines()[0]).not.toContain("outside");
  });

  it("says so for a plain file too, and nothing when it only makes the folder", () => {
    const lines = spyOnLogs();
    const home = temporaryHome();
    writeFileSync(join(home, ".shepod"), "");
    ensureShepodFolder(home);
    ensureShepodFolder(temporaryHome());
    expect(lines()).toHaveLength(1);
  });

  it("names no provider in what it logs, since every agent may log it", () => {
    const lines = spyOnLogs();
    const home = temporaryHome();
    symlinkSync(join(home, "outside"), join(home, ".shepod"));

    ensureShepodFolder(home);

    expect(lines()[0]).toContain("what was kept there is no longer seen");
    expect(lines()[0]).not.toMatch(/codex|claude/i);
  });

  it("throws when the disk refuses it", () => {
    expect(() => ensureShepodFolder("/dev/null")).toThrow("ENOTDIR");
  });
});
