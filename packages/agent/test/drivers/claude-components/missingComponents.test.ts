import { describe, expect, it } from "vitest";

import { listComponents, missingComponents } from "../../../src/drivers/claude-components.ts";
import { updateProfileFolder } from "../../../src/profile/profile-folder.ts";
import { profileFile, temporaryHome } from "../../helpers.ts";

const FILES = [
  profileFile("skills/java/SKILL.md", "---\nname: java\n---\n"),
  profileFile("agents/reviewer.md", "---\nname: reviewer\n---\n"),
];

describe("missingComponents", () => {
  it("gives what is installed and was not announced", () => {
    const folder = updateProfileFolder(temporaryHome(), undefined, FILES);
    const installed = listComponents(folder);

    const announced = { skills: ["debug", "profile:java"], agents: ["profile:reviewer"] };
    expect(missingComponents(installed, folder, announced)).toEqual([]);
    expect(missingComponents(installed, folder, { skills: ["java"] })).toEqual([
      "skill profile:java",
      "sub-agent profile:reviewer",
    ]);
  });

  it("does not take a skill for a sub-agent of the same name", () => {
    const folder = updateProfileFolder(temporaryHome(), undefined, FILES);
    const announced = { skills: ["profile:java", "profile:reviewer"], agents: [] };

    expect(missingComponents(listComponents(folder), folder, announced)).toEqual([
      "sub-agent profile:reviewer",
    ]);
  });

  it("ignores what a new version removed or added while Claude Code started", () => {
    const home = temporaryHome();
    const installed = listComponents(updateProfileFolder(home, undefined, FILES));
    const folder = updateProfileFolder(home, undefined, [
      profileFile("skills/sql/SKILL.md", "---\nname: sql\n---\n"),
    ]);

    expect(missingComponents(installed, folder, { skills: [] })).toEqual([]);
  });
});
