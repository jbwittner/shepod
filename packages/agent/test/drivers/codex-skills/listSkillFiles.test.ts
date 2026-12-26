import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { listSkillFiles } from "../../../src/drivers/codex-skills.ts";
import { temporaryHome } from "../../helpers.ts";

/** Puts a skill of this name in the folder. */
function addSkill(folder: string, name: string): void {
  mkdirSync(join(folder, name), { recursive: true });
  writeFileSync(join(folder, name, "SKILL.md"), "Do it.");
}

describe("listSkillFiles", () => {
  it("gives the real path of each SKILL.md, by the name of its folder", () => {
    const home = temporaryHome();
    const folder = join(home, "skills");
    addSkill(folder, "java");
    addSkill(folder, "git");
    mkdirSync(join(folder, "empty"));
    symlinkSync(folder, join(home, "link"));

    expect([...listSkillFiles(join(home, "link"))]).toEqual([
      ["git", join(realpathSync(folder), "git", "SKILL.md")],
      ["java", join(realpathSync(folder), "java", "SKILL.md")],
    ]);
  });

  it("gives nothing for a profile without skills, which has no such folder", () => {
    expect([...listSkillFiles(join(temporaryHome(), "skills"))]).toEqual([]);
  });
});
