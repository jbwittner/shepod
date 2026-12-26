import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { listSkillFiles, missingSkills } from "../../../src/drivers/codex-skills.ts";
import { temporaryHome } from "../../helpers.ts";

/** A folder with the skills "git" and "java", and the path of the SKILL.md of each. */
function installSkills(): { folder: string; installed: Map<string, string>; paths: string[] } {
  const folder = join(temporaryHome(), "skills");
  for (const name of ["git", "java"]) {
    mkdirSync(join(folder, name), { recursive: true });
    writeFileSync(join(folder, name, "SKILL.md"), "Do it.");
  }
  const installed = listSkillFiles(folder);
  return { folder, installed, paths: [...installed.values()] };
}

describe("missingSkills", () => {
  it("finds nothing when Codex loaded them all, among others", () => {
    const { folder, installed, paths } = installSkills();
    const skills = [...paths, "/work/.agents/skills/other/SKILL.md"].map((path) => ({
      path,
      enabled: true,
    }));
    expect(missingSkills(installed, folder, { data: [{ skills }] })).toEqual([]);
  });

  it("names a skill that Codex left out or disabled, even with another one of the same name", () => {
    const { folder, installed, paths } = installSkills();
    const skills = [
      { path: paths[0] ?? "", enabled: false },
      { path: "/work/.agents/skills/java/SKILL.md", enabled: true },
    ];
    expect(missingSkills(installed, folder, { data: [{ skills }] })).toEqual(["git", "java"]);
  });

  it("ignores a skill that a new version removed meanwhile", () => {
    const { folder, installed } = installSkills();
    rmSync(join(folder, "java"), { recursive: true });
    expect(missingSkills(installed, folder, { data: [] })).toEqual(["git"]);
  });
});
