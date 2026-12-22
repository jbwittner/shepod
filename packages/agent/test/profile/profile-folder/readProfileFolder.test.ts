import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { readProfileFolder, updateProfileFolder } from "../../../src/profile/profile-folder.ts";
import { profileFile, temporaryHome } from "../../helpers.ts";

describe("readProfileFolder", () => {
  it("gives the contents of the skills and the sub-agents that were installed", () => {
    const home = temporaryHome();
    updateProfileFolder(home, "Be kind.", [
      profileFile("agents/a.md", "one"),
      profileFile("skills/java/SKILL.md", "two"),
    ]);

    const contents = readProfileFolder(home).map((text) => Buffer.from(text, "base64").toString());
    expect(contents.sort()).toEqual(["one", "two"]);
  });

  it("gives nothing without a profile, or when its folder is not one", () => {
    const home = temporaryHome();
    expect(readProfileFolder(home)).toEqual([]);
    mkdirSync(join(home, ".shepod"));
    writeFileSync(join(home, ".shepod/profile"), "a file");
    expect(readProfileFolder(home)).toEqual([]);
  });

  it("follows no link, and stops at the bounds of a profile", () => {
    const home = temporaryHome();
    const skills = join(home, ".shepod/profile", "skills");
    mkdirSync(skills, { recursive: true });
    writeFileSync(join(home, "secret"), "secret");
    symlinkSync(join(home, "secret"), join(skills, "link"));
    writeFileSync(join(skills, "huge"), Buffer.alloc(1_048_577));
    for (let index = 0; index < 201; index += 1) {
      writeFileSync(join(skills, `file${index}`), String(index));
    }

    const contents = readProfileFolder(home);
    expect(contents).toHaveLength(200);
    expect(contents).not.toContain(Buffer.from("secret").toString("base64"));
  });
});
