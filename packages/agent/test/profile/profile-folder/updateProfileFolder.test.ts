import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { updateProfileFolder } from "../../../src/profile/profile-folder.ts";
import { profileFile, temporaryHome } from "../../helpers.ts";

/** The permissions of a file, without its type. */
function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

const SKILL = "skills/java/SKILL.md";

describe("updateProfileFolder", () => {
  it("writes each file as it was, bytes and executable bit, with SOUL.md", () => {
    const home = temporaryHome();
    const image = Buffer.from([0, 255, 10, 13]);
    const folder = updateProfileFolder(home, "Be kind.", [
      profileFile(SKILL, "# é"),
      profileFile("skills/java/scripts/run.sh", "#!/bin/sh\n", true),
      profileFile("skills/java/logo.png", image),
    ]);

    expect(folder).toBe(join(home, ".shepod/profile"));
    expect(readFileSync(join(folder, "SOUL.md"), "utf8")).toBe("Be kind.");
    expect(readFileSync(join(folder, SKILL), "utf8")).toBe("# é");
    expect(readFileSync(join(folder, "skills/java/logo.png"))).toEqual(image);
    expect(modeOf(join(folder, SKILL))).toBe(0o644);
    expect(modeOf(join(folder, "skills/java/scripts/run.sh"))).toBe(0o755);
  });

  it("does not write again a file that is already right", () => {
    const home = temporaryHome();
    const path = join(updateProfileFolder(home, undefined, [profileFile(SKILL, "same")]), SKILL);
    const { ino } = statSync(path);

    updateProfileFolder(home, undefined, [profileFile(SKILL, "same")]);
    expect(statSync(path).ino).toBe(ino);
  });

  it("puts back what the agent changed, and removes what it added or what is no longer used", () => {
    const home = temporaryHome();
    const files = [profileFile(SKILL, "right"), profileFile("skills/java/run.sh", "x", true)];
    const folder = updateProfileFolder(home, "Be kind.", [
      ...files,
      profileFile("skills/old/SKILL.md", "old"),
    ]);
    writeFileSync(join(folder, SKILL), "wrong");
    chmodSync(join(folder, "skills/java/run.sh"), 0o644);
    mkdirSync(join(folder, "hooks"));
    writeFileSync(join(folder, "hooks/hooks.json"), "{}");
    writeFileSync(join(folder, ".mcp.json"), "{}");

    updateProfileFolder(home, undefined, files);

    expect(readFileSync(join(folder, SKILL), "utf8")).toBe("right");
    expect(modeOf(join(folder, "skills/java/run.sh"))).toBe(0o755);
    expect(readdirSync(folder)).toEqual(["skills"]);
    expect(readdirSync(join(folder, "skills"))).toEqual(["java"]);
  });

  it("never writes through a link that the agent put in the way", () => {
    const home = temporaryHome();
    const outside = join(home, "outside");
    mkdirSync(join(outside, "java"), { recursive: true });
    writeFileSync(join(outside, "java/SKILL.md"), "untouched");
    const folder = updateProfileFolder(home, undefined, []);
    symlinkSync(outside, join(folder, "skills"));

    updateProfileFolder(home, undefined, [profileFile(SKILL, "new")]);

    expect(readFileSync(join(outside, "java/SKILL.md"), "utf8")).toBe("untouched");
    expect(readFileSync(join(folder, SKILL), "utf8")).toBe("new");
  });

  it("starts from an empty folder when the old one is locked, or is no folder", () => {
    const home = temporaryHome();
    const files = [profileFile(SKILL, "new")];
    const folder = updateProfileFolder(home, undefined, []);
    mkdirSync(join(folder, "cache"));
    writeFileSync(join(folder, "cache/module"), "old");
    chmodSync(join(folder, "cache"), 0o555);

    updateProfileFolder(home, undefined, files);
    expect(readFileSync(join(folder, SKILL), "utf8")).toBe("new");
    expect(existsSync(join(folder, "cache"))).toBe(false);

    const other = temporaryHome();
    mkdirSync(join(other, ".shepod"));
    writeFileSync(join(other, ".shepod/profile"), "a file");
    updateProfileFolder(other, undefined, files);
    expect(readFileSync(join(other, ".shepod/profile", SKILL), "utf8")).toBe("new");
  });

  it("leaves alone what the owner of the disk keeps in a folder of the same name", () => {
    const home = temporaryHome();
    mkdirSync(join(home, "profile"));
    writeFileSync(join(home, "profile/mine.txt"), "mine");

    updateProfileFolder(home, "Be kind.", []);

    expect(readFileSync(join(home, "profile/mine.txt"), "utf8")).toBe("mine");
  });

  it("does not follow a link in place of its own folder", () => {
    const home = temporaryHome();
    const outside = join(home, "outside");
    mkdirSync(join(outside, "profile"), { recursive: true });
    writeFileSync(join(outside, "profile/mine.txt"), "mine");
    symlinkSync(outside, join(home, ".shepod"));

    const folder = updateProfileFolder(home, "Be kind.", []);

    expect(readFileSync(join(folder, "SOUL.md"), "utf8")).toBe("Be kind.");
    expect(readdirSync(join(outside, "profile"))).toEqual(["mine.txt"]);
  });

  it("writes a file whose name is as long as the disk accepts", () => {
    const home = temporaryHome();
    const path = `skills/java/${"n".repeat(250)}.md`;

    const folder = updateProfileFolder(home, undefined, [profileFile(path, "x")]);

    expect(readFileSync(join(folder, path), "utf8")).toBe("x");
  });

  it("leaves no old folder behind when the disk goes on refusing", () => {
    const home = temporaryHome();
    const files = [profileFile(`skills/java/${"n".repeat(300)}`, "x")];
    updateProfileFolder(home, "Be kind.", []);

    expect(() => updateProfileFolder(home, undefined, files)).toThrow("ENAMETOOLONG");
    expect(() => updateProfileFolder(home, undefined, files)).toThrow("ENAMETOOLONG");

    const names = readdirSync(join(home, ".shepod"));
    expect(names.filter((name) => name !== "profile")).toEqual([]);
  });

  it("refuses a path that leaves the folder, and writes nothing", () => {
    const home = temporaryHome();
    const files = [profileFile("skills/a/../../../x", "x")];

    expect(() => updateProfileFolder(home, undefined, files)).toThrow(
      "a file of the profile is misplaced",
    );
    expect(existsSync(join(home, ".shepod/profile"))).toBe(false);
  });
});
