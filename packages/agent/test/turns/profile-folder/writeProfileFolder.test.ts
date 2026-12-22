import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ProfileFile } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { writeProfileFolder } from "../../../src/turns/profile-folder.ts";
import { temporaryHome } from "../../helpers.ts";

/** The permissions of a file, without its type. */
function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

/** A file of a profile with this content. */
function file(path: string, content: Buffer, isExecutable = false): ProfileFile {
  return { path, content: content.toString("base64"), isExecutable };
}

describe("writeProfileFolder", () => {
  it("writes each file as it was, bytes and executable bit", () => {
    const home = temporaryHome();
    const image = Buffer.from([0, 255, 10, 13]);
    const folder = writeProfileFolder(home, "one", [
      file("skills/java/SKILL.md", Buffer.from("# é")),
      file("skills/java/scripts/run.sh", Buffer.from("#!/bin/sh\n"), true),
      file("skills/java/logo.png", image),
    ]);

    expect(folder).toBe(join(home, "profiles", "one", "profile"));
    expect(readFileSync(join(folder, "skills/java/SKILL.md"), "utf8")).toBe("# é");
    expect(readFileSync(join(folder, "skills/java/logo.png"))).toEqual(image);
    expect(modeOf(join(folder, "skills/java/SKILL.md"))).toBe(0o644);
    expect(modeOf(join(folder, "skills/java/scripts/run.sh"))).toBe(0o755);
  });

  it("removes what an earlier turn left or added", () => {
    const home = temporaryHome();
    const old = join(home, "profiles", "one", "profile", "skills", "old");
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, "SKILL.md"), "old");

    writeProfileFolder(home, "one", []);

    expect(existsSync(old)).toBe(false);
  });

  it("writes the profile even when what an earlier turn left cannot be deleted", () => {
    const home = temporaryHome();
    const locked = join(home, "profiles", "one", "profile", "cache");
    mkdirSync(locked, { recursive: true });
    writeFileSync(join(locked, "module"), "old");
    chmodSync(locked, 0o555);

    const folder = writeProfileFolder(home, "one", [
      file("skills/java/SKILL.md", Buffer.from("new")),
    ]);

    expect(readFileSync(join(folder, "skills/java/SKILL.md"), "utf8")).toBe("new");
    expect(existsSync(locked)).toBe(false);
  });

  it("refuses a path that leaves the folder, and writes nothing", () => {
    const home = temporaryHome();
    const files = [file("skills/a/../../../../x", Buffer.from("x"))];

    expect(() => writeProfileFolder(home, "one", files)).toThrow(
      "a file of the profile is misplaced",
    );
    expect(existsSync(join(home, "x"))).toBe(false);
  });
});
