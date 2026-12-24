import { existsSync, lstatSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ensureShepodFolder } from "../../../src/profile/profile-folder.ts";
import { temporaryHome } from "../../helpers.ts";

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

  it("throws when the disk refuses it", () => {
    expect(() => ensureShepodFolder("/dev/null")).toThrow("ENOTDIR");
  });
});
