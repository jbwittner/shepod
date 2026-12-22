import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { listComponents } from "../../../src/drivers/claude-components.ts";
import { updateProfileFolder } from "../../../src/profile/profile-folder.ts";
import { profileFile, temporaryHome } from "../../helpers.ts";

describe("listComponents", () => {
  it("names the skills and the sub-agents of a profile as Claude Code does", () => {
    const folder = updateProfileFolder(temporaryHome(), "Be kind.", [
      profileFile("skills/java/SKILL.md", "---\nname: java\n---\nuser-invocable: false"),
      profileFile("skills/java/scripts/run.sh", "x"),
      profileFile("skills/Up.per_1/SKILL.md", "---\nname: Up.per_1\n---\n"),
      profileFile("agents/reviewer.md", "---\nname: reviewer\n---\n"),
    ]);

    expect(listComponents(folder)).toEqual([
      "skill profile:Up-per_1",
      "skill profile:java",
      "sub-agent profile:reviewer",
    ]);
  });

  it("leaves out a skill hidden from the user, which Claude Code does not announce", () => {
    const folder = updateProfileFolder(temporaryHome(), undefined, [
      profileFile("skills/a/SKILL.md", "---\nname: a\nuser-invocable: false\n---\n"),
      profileFile("skills/b/SKILL.md", "---\r\nname: b\r\nuser-invocable: true\r\n---\r\n"),
    ]);

    expect(listComponents(folder)).toEqual(["skill profile:b"]);
    // An invisible mark that some editors write first.
    const marked = "\uFEFF---\nname: c\nuser-invocable: false\n---\n";
    const other = [profileFile("skills/c/SKILL.md", marked)];
    expect(listComponents(updateProfileFolder(temporaryHome(), undefined, other))).toEqual([]);
  });

  it("gives nothing for a profile without skills, or a folder that is not there", () => {
    const home = temporaryHome();

    expect(listComponents(updateProfileFolder(home, "Be kind.", []))).toEqual([]);
    expect(listComponents(join(home, "missing"))).toEqual([]);
  });
});
