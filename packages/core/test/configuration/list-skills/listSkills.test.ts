import { describe, expect, it } from "vitest";

import { listSkills, type SkillList } from "../../../src/configuration/list-skills.ts";
import type { AgentConfiguration } from "../../../src/configuration/repository-configuration.ts";
import type { RepositoryTree } from "../../../src/configuration/repository-tree.ts";
import { skillDocument, type TestFile, treeOf } from "../../helpers.ts";

/** An agent with these folders; whether its configuration is right does not matter here. */
function agentOf(name: string, skillFolders: string[], profile?: string): AgentConfiguration {
  const agent: AgentConfiguration = {
    name,
    skillFolders,
    result: { kind: "refused", message: "its profile is wrong" },
  };
  if (profile !== undefined) {
    agent.profile = profile;
  }
  return agent;
}

/** The folders of these skills with the agents that use each. */
function usersOf({ skills }: SkillList): Record<string, string[]> {
  return Object.fromEntries(skills.map((skill) => [skill.folder, skill.users]));
}

describe("listSkills", () => {
  it("gives the skills by folder, with their document and the agents that use them", async () => {
    const tree = treeOf({
      "skills/stories/SKILL.md": skillDocument("stories"),
      "skills/java/SKILL.md": skillDocument("java"),
    });
    const agents = [agentOf("po", ["skills/stories"]), agentOf("dev", ["skills/stories"])];

    expect(await listSkills(tree, agents)).toEqual({
      isCut: false,
      skills: [
        {
          folder: "skills/java",
          name: "java",
          description: "How to java",
          document: skillDocument("java"),
          users: [],
        },
        {
          folder: "skills/stories",
          name: "stories",
          description: "How to stories",
          document: skillDocument("stories"),
          users: ["po", "dev"],
        },
      ],
    });
  });

  it("gives the skills of a group, of a profile, and of a folder outside skills/", async () => {
    const tree = treeOf({
      "skills/java/tests/SKILL.md": skillDocument("tests"),
      "skills/java/README.md": "Not a skill",
      "profiles/dev/skills/notes/SKILL.md": skillDocument("notes"),
      "profiles/unused/skills/other/SKILL.md": skillDocument("other"),
      "extra/SKILL.md": skillDocument("extra"),
    });
    const agents = [agentOf("dev", ["skills/java", "extra"], "profiles/dev")];

    expect(usersOf(await listSkills(tree, agents))).toEqual({
      extra: ["dev"],
      "profiles/dev/skills/notes": ["dev"],
      "skills/java/tests": ["dev"],
    });
  });

  it("gives the skills of an agent whose folder is the root of the repository", async () => {
    const tree = treeOf({ "java/SKILL.md": skillDocument("java") });

    expect(usersOf(await listSkills(tree, [agentOf("dev", ["."])]))).toEqual({ java: ["dev"] });
  });

  it("does not take a document inside a skill for another skill", async () => {
    const tree = treeOf({
      "skills/java/SKILL.md": skillDocument("java"),
      "skills/java/examples/SKILL.md": skillDocument("example"),
    });

    expect(usersOf(await listSkills(tree, [agentOf("dev", ["skills/java"])]))).toEqual({
      "skills/java": ["dev"],
    });
  });

  it("keeps two folders whose skills have the same name", async () => {
    const tree = treeOf({
      "skills/a/SKILL.md": skillDocument("java", "First"),
      "skills/b/SKILL.md": skillDocument("java", "Second"),
    });
    const { skills } = await listSkills(tree, []);

    expect(skills.map((skill) => [skill.folder, skill.name, skill.description])).toEqual([
      ["skills/a", "java", "First"],
      ["skills/b", "java", "Second"],
    ]);
  });

  it("says what is wrong with a skill, under the name of its folder", async () => {
    const files: Record<string, TestFile> = {
      "skills/empty/SKILL.md": "Nothing",
      "skills/large/SKILL.md": "a".repeat(1_048_577),
      "skills/link/SKILL.md": { link: "../../secret" },
    };

    expect((await listSkills(treeOf(files), [])).skills).toEqual([
      {
        folder: "skills/empty",
        name: "empty",
        error: "`skills/empty/SKILL.md`: `description` is missing",
        users: [],
      },
      {
        folder: "skills/large",
        name: "large",
        error: "`skills/large/SKILL.md` is larger than 1 MiB",
        users: [],
      },
      {
        folder: "skills/link",
        name: "link",
        error: "`skills/link/SKILL.md` is a symbolic link, which is not supported",
        users: [],
      },
    ]);
  });

  it("never reads what is not a file, whose content Git may not have", async () => {
    const tree = treeOf({ "skills/sub/SKILL.md": { submodule: true } });
    const strict: RepositoryTree = {
      ...tree,
      read: (files) => {
        if (files.some((file) => file.kind !== "file")) {
          throw new Error("missing object");
        }
        return tree.read(files);
      },
    };

    expect((await listSkills(strict, [])).skills).toMatchObject([
      {
        folder: "skills/sub",
        error: "`skills/sub/SKILL.md` is a submodule, which is not supported",
      },
    ]);
  });

  it("cuts a list of more than 200 skills, and keeps those in use", async () => {
    const files: Record<string, TestFile> = { "skills/zzz/SKILL.md": skillDocument("zzz") };
    for (let number = 100; number < 300; number += 1) {
      files[`skills/s${number}/SKILL.md`] = skillDocument(`s${number}`);
    }
    const { skills, isCut } = await listSkills(treeOf(files), [agentOf("dev", ["skills/zzz"])]);

    expect(isCut).toBe(true);
    expect(skills).toHaveLength(200);
    expect(skills.at(-1)?.folder).toBe("skills/zzz");
  });

  it("leaves out the unused skills past 1 MiB, never those in use", async () => {
    const half = skillDocument("half").padEnd(600_000, "a");
    const tree = treeOf({
      "skills/a/SKILL.md": half,
      "skills/b/SKILL.md": half,
      "skills/c/SKILL.md": half,
      "skills/d/SKILL.md": half,
    });
    const list = await listSkills(tree, [agentOf("dev", ["skills/c", "skills/d"])]);

    expect(list.isCut).toBe(true);
    expect(Object.keys(usersOf(list))).toEqual(["skills/a", "skills/c", "skills/d"]);
  });

  it("fails when the repository can no longer be read", async () => {
    const tree = treeOf({ "skills/java/SKILL.md": skillDocument("java") });
    const broken = { ...tree, read: () => Promise.reject(new Error("git stopped")) };

    await expect(listSkills(broken, [])).rejects.toThrow("git stopped");
  });
});
