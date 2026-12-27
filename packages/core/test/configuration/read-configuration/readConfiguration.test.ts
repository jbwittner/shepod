import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { unsupportedSetting } from "@jbwittner/shepod-common";
import { describe, expect, it, vi } from "vitest";

import { readConfiguration } from "../../../src/configuration/read-configuration.ts";
import type {
  AgentConfiguration,
  AgentContent,
} from "../../../src/configuration/repository-configuration.ts";
import {
  BASE_PROFILE,
  COMMIT,
  PROFILE_TEXT,
  SETTINGS,
  skillDocument,
  type TestFile,
  treeOf,
} from "../../helpers.ts";

/** What the user reads for a repository of version 1. */
const OLD_VERSION_ERROR =
  "`shepod.yaml` is in version 1: move `provider` and `model` to the variables of each agent, then write `version: 2`";

/** The agents of a repository that holds these files. */
async function agentsOf(files: Record<string, TestFile>): Promise<AgentConfiguration[]> {
  const configuration = await readConfiguration(treeOf({ ...BASE_PROFILE, ...files }), COMMIT);
  expect(configuration.error).toBeUndefined();
  return configuration.agents;
}

/** What the agent "demo" receives, whose entry in shepod.yaml is this one; throws its error. */
async function contentOf(entry: string, files: Record<string, TestFile>): Promise<AgentContent> {
  const [agent] = await agentsOf({
    "shepod.yaml": `version: 2\nagents:\n  demo: ${entry}\n`,
    ...files,
  });
  if (agent?.result.kind !== "ready") {
    throw new Error(agent?.result.message);
  }
  return agent.result.content;
}

/** The paths that an agent receives. */
function pathsOf(content: AgentContent): string[] {
  return content.files.map((file) => file.path);
}

/** The configuration repository that users copy, at the root of this one. */
const EXAMPLE_FOLDER = fileURLToPath(
  new URL("../../../../../examples/agents-config", import.meta.url),
);

/** The files of the example, by path from its root. */
async function readExample(): Promise<Record<string, TestFile>> {
  const files: Record<string, TestFile> = {};
  const entries = await readdir(EXAMPLE_FOLDER, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile()) {
      const path = join(entry.parentPath, entry.name);
      files[relative(EXAMPLE_FOLDER, path)] = await readFile(path);
    }
  }
  return files;
}

/** What a profile that still limits an agent, or gives it every right, is told. */
const NO_PERMISSIONS_ERROR =
  "`permissions` no longer exists: remove it. Every agent has every right in its container";

describe("readConfiguration", () => {
  it("accepts every agent of the example repository", async () => {
    const configuration = await readConfiguration(treeOf(await readExample()), COMMIT);

    expect(configuration.error).toBeUndefined();
    const summaries = configuration.agents.map(({ name, result }) => {
      if (result.kind !== "ready") {
        throw new Error(`${name}: ${result.message}`);
      }
      const { skills, subagents } = result.content;
      return {
        name,
        skills: skills.map((skill) => skill.name).sort(),
        subagents: subagents.map((subagent) => subagent.name),
      };
    });
    expect(summaries).toEqual([
      {
        name: "demo",
        skills: ["bug-fixing", "commit-messages", "new-project"],
        subagents: ["code-reviewer"],
      },
      {
        name: "researcher",
        skills: ["decision-note"],
        subagents: [],
      },
      {
        name: "codex",
        skills: ["bug-fixing", "commit-messages"],
        subagents: ["code-reviewer"],
      },
    ]);
  });

  it("gives the example's Codex agent nothing that Codex cannot apply", async () => {
    const configuration = await readConfiguration(treeOf(await readExample()), COMMIT);
    const codex = configuration.agents.find((agent) => agent.name === "codex");
    if (codex?.result.kind !== "ready") {
      throw new Error("the example has no usable Codex agent");
    }

    expect(unsupportedSetting("codex", codex.result.content)).toBeUndefined();
    expect(codex.result.content.soul).toContain("software developer");
    expect(codex.result.content.settings).toEqual({
      description: "Writes code with Codex",
      effort: "medium",
    });
  });

  it("gives each agent its profile and its skills, and nothing of the others", async () => {
    const agents = await agentsOf({
      "shepod.yaml": [
        "version: 2",
        "agents:",
        "  dev: { profile: profiles/dev, skills: [skills/java] }",
        "  po: { profile: base, skills: [skills/stories] }",
        "  demo: { profile: base }",
      ].join("\n"),
      "profiles/dev/profile.yaml": `${PROFILE_TEXT}description: Java developer\n`,
      "profiles/dev/SOUL.md": "You are a developer.",
      "profiles/dev/agents/reviewer.md": "---\nname: reviewer\ndescription: Reviews\n---\nReview.",
      "profiles/dev/skills/notes/SKILL.md": skillDocument("notes"),
      "skills/java/conventions/SKILL.md": skillDocument("conventions"),
      "skills/java/conventions/scripts/run.sh": { script: "#!/bin/sh\n" },
      "skills/java/migrations/SKILL.md": skillDocument("migrations"),
      "skills/java/README.md": "Not a skill",
      "skills/stories/SKILL.md": skillDocument("stories"),
    });

    expect(agents.map(({ name, profile, skillFolders }) => [name, profile, skillFolders])).toEqual([
      ["dev", "profiles/dev", ["skills/java"]],
      ["po", "base", ["skills/stories"]],
      ["demo", "base", []],
    ]);
    expect(agents[0]?.result).toEqual({
      kind: "ready",
      content: {
        settings: { ...SETTINGS, description: "Java developer" },
        soul: "You are a developer.",
        skills: [
          { name: "notes", description: "How to notes", folder: "profiles/dev/skills/notes" },
          {
            name: "conventions",
            description: "How to conventions",
            folder: "skills/java/conventions",
          },
          {
            name: "migrations",
            description: "How to migrations",
            folder: "skills/java/migrations",
          },
        ],
        subagents: [{ name: "reviewer", description: "Reviews", instructions: "Review." }],
        files: [
          {
            path: "skills/notes/SKILL.md",
            content: Buffer.from(skillDocument("notes")).toString("base64"),
            isExecutable: false,
          },
          {
            path: "skills/conventions/SKILL.md",
            content: Buffer.from(skillDocument("conventions")).toString("base64"),
            isExecutable: false,
          },
          {
            path: "skills/conventions/scripts/run.sh",
            content: Buffer.from("#!/bin/sh\n").toString("base64"),
            isExecutable: true,
          },
          {
            path: "skills/migrations/SKILL.md",
            content: Buffer.from(skillDocument("migrations")).toString("base64"),
            isExecutable: false,
          },
        ],
      },
    });
    expect(agents[2]?.result).toEqual({
      kind: "ready",
      content: { settings: SETTINGS, skills: [], subagents: [], files: [] },
    });
  });

  it("writes a skill in a folder that has its name, which Claude Code uses", async () => {
    const content = await contentOf("{ profile: base, skills: [tools/a-folder] }", {
      "tools/a-folder/SKILL.md": skillDocument("java"),
      "tools/a-folder/images/logo.png": Buffer.from([0xff, 0x00]),
    });

    expect(pathsOf(content)).toEqual(["skills/java/SKILL.md", "skills/java/images/logo.png"]);
    expect(content.files[1]?.content).toBe("/wA=");
  });

  it("counts a skill reached twice once, however its folder is written", async () => {
    const content = await contentOf(
      "{ profile: base, skills: [skills, ./skills/java/, skills/java] }",
      {
        "skills/java/SKILL.md": skillDocument("java"),
      },
    );

    expect(pathsOf(content)).toEqual(["skills/java/SKILL.md"]);
  });

  it("accepts the root of the repository as a group of skills", async () => {
    const content = await contentOf("{ profile: base, skills: [.] }", {
      "java/SKILL.md": skillDocument("java"),
    });

    expect(content.skills).toMatchObject([{ name: "java", folder: "java" }]);
  });

  it("lists the skills, and lets no wrong one that is unused stop an agent", async () => {
    const files = {
      ...BASE_PROFILE,
      "shepod.yaml": "version: 2\nagents:\n  demo: { profile: base, skills: [skills/java] }\n",
      "skills/java/SKILL.md": skillDocument("java"),
      "skills/wrong/SKILL.md": "Nothing",
    };
    const { error, agents, skills, isSkillListCut } = await readConfiguration(
      treeOf(files),
      COMMIT,
    );

    expect(error).toBeUndefined();
    expect(agents[0]?.result.kind).toBe("ready");
    expect(skills.map(({ folder, users }) => [folder, users])).toEqual([
      ["skills/java", ["demo"]],
      ["skills/wrong", []],
    ]);
    expect(isSkillListCut).toBeUndefined();
  });

  it("accepts a blank SOUL.md and an empty folder of skills", async () => {
    const content = await contentOf("{ profile: p }", {
      "p/profile.yaml": PROFILE_TEXT,
      "p/SOUL.md": "\n",
      "p/skills/.gitkeep": "",
    });

    expect(content).toEqual({
      settings: SETTINGS,
      skills: [],
      subagents: [],
      files: [],
    });
  });

  it.each([
    ["provider: claude\n", "`provider` is now the variable `SHEPOD_PROVIDER` of the agent"],
    ["model: claude-opus-5-6\n", "`model` is now the variable `SHEPOD_MODEL` of the agent"],
    ["model:\n", "`model` is now the variable `SHEPOD_MODEL` of the agent"],
    [
      "model: x\nprovider: claude\n",
      "`provider` is now the variable `SHEPOD_PROVIDER` of the agent",
    ],
    ["permissions: all\n", NO_PERMISSIONS_ERROR],
    ["permissions: read-only\n", NO_PERMISSIONS_ERROR],
    ["modle: x\npermissions:\n", NO_PERMISSIONS_ERROR],
    ["modle: x\nmodel: x\n", "`model` is now the variable `SHEPOD_MODEL` of the agent"],
  ])("refuses the agents of a profile that holds %j, and only them", async (settings, error) => {
    const agents = await agentsOf({
      "shepod.yaml": [
        "version: 2",
        "agents:",
        "  dev: { profile: profiles/developer }",
        "  demo: { profile: base }",
      ].join("\n"),
      "base/profile.yaml": "effort: high\n",
      "profiles/developer/profile.yaml": `effort: high\n${settings}`,
    });

    expect(agents.map(({ name, result }) => [name, result.kind])).toEqual([
      ["dev", "refused"],
      ["demo", "ready"],
    ]);
    expect(agents[0]?.result).toEqual({
      kind: "refused",
      message: `\`profiles/developer/profile.yaml\`: ${error}`,
    });
  });

  it.each([
    [{}, "`shepod.yaml` is missing"],
    [{ "shepod.yaml": { link: "x" } }, "`shepod.yaml` is a symbolic link, which is not supported"],
    [{ "shepod.yaml": "version: 3\nagents: {}\n" }, "`shepod.yaml`: `version` must be 2"],
    [{ "shepod.yaml": "version: 3\nagent: {}\n" }, "`shepod.yaml`: `version` must be 2"],
    [{ "shepod.yaml": "version: 1\nagents: {}\n" }, OLD_VERSION_ERROR],
    [{ "shepod.yaml": "version: 1\nagent: {}\n" }, OLD_VERSION_ERROR],
    [{ "shepod.yaml": "agents: {}\n" }, "`shepod.yaml`: `version` is missing"],
    [{ "shepod.yaml": "version: 2\n" }, "`shepod.yaml`: `agents` is missing"],
    [{ "shepod.yaml": "a: [" }, "`shepod.yaml`: invalid YAML at line 1"],
    [
      { "shepod.yaml": "version: 2\nagents: {}\nagent: {}\n" },
      "`shepod.yaml`: unknown setting `agent`",
    ],
  ])("refuses the whole version for %j", async (files, error) => {
    expect(await readConfiguration(treeOf(files), COMMIT)).toEqual({
      commit: COMMIT,
      error,
      agents: [],
      skills: [],
    });
  });

  it.each([
    ["{ profil: x }", {}, "`shepod.yaml`: unknown setting `agents.demo.profil`"],
    ["", {}, "`shepod.yaml`: `agents.demo` holds no settings"],
    ["{}", {}, "`shepod.yaml`: `agents.demo.profile` is missing"],
    ["{ skills: [s] }", {}, "`shepod.yaml`: `agents.demo.profile` is missing"],
    ["{ profile: p }", { "p/profile.yaml": "" }, "`p/profile.yaml`: `effort` is missing"],
    ["{ profile: ../x }", {}, "`shepod.yaml`: `agents.demo.profile` leaves the repository"],
    ["{ profile: /x }", {}, "`shepod.yaml`: `agents.demo.profile` leaves the repository"],
    [
      "{ profile: base, skills: [a/../../x] }",
      {},
      "`shepod.yaml`: `agents.demo.skills` leaves the repository",
    ],
    ["{ profile: p }", {}, "`p/profile.yaml` is missing"],
    ["{ profile: p }", { "p/SOUL.md": "x" }, "`p/profile.yaml` is missing"],
    ["{ profile: base, skills: [s] }", {}, "`s` holds no skill: `SKILL.md` is missing"],
    [
      "{ profile: base, skills: [s] }",
      { "s/a.md": "x" },
      "`s` holds no skill: `SKILL.md` is missing",
    ],
    ["{ profile: base, skills: [s] }", { s: "x" }, "`s` holds no skill: `SKILL.md` is missing"],
    [
      "{ profile: base, skills: [s] }",
      { "s/SKILL.md": "x" },
      "`s/SKILL.md`: `description` is missing",
    ],
    [
      "{ profile: base, skills: [s] }",
      { s: { link: "x" } },
      "`s` is a symbolic link, which is not supported",
    ],
    [
      "{ profile: base, skills: [a/s] }",
      { a: { link: "x" } },
      "`a` is a symbolic link, which is not supported",
    ],
    [
      "{ profile: base, skills: [s] }",
      { s: { submodule: true } },
      "`s` is a submodule, which is not supported",
    ],
    [
      "{ profile: base, skills: [s] }",
      { "s/a/SKILL.md": skillDocument("a"), "s/b": { submodule: true } },
      "`s/b` is a submodule, which is not supported",
    ],
    [
      "{ profile: base, skills: [s] }",
      { "s/SKILL.md": skillDocument("s"), "s/deep/link": { link: "/etc/passwd" } },
      "`s/deep/link` is a symbolic link, which is not supported",
    ],
    [
      "{ profile: p }",
      { "p/profile.yaml": PROFILE_TEXT.replace("high", "SECRET") },
      "`p/profile.yaml`: `effort` must be low, medium, high, xhigh or max",
    ],
    [
      "{ profile: p }",
      { "p/profile.yaml": PROFILE_TEXT, "p/SOUL.md": { link: "x" } },
      "`p/SOUL.md` is a symbolic link, which is not supported",
    ],
    [
      "{ profile: p }",
      { "p/profile.yaml": PROFILE_TEXT, "p/SOUL.md": "é".repeat(20_001) },
      "`p/SOUL.md` must hold at most 20000 characters",
    ],
    [
      "{ profile: p }",
      {
        "p/profile.yaml": PROFILE_TEXT,
        "p/agents/a.md": "---\nname: a\ndescription: d\nhooks: {}\n---\n",
      },
      "`p/agents/a.md`: unknown setting `hooks`",
    ],
    [
      "{ profile: base, skills: [s] }",
      { "s/SKILL.md": skillDocument("s"), "s/a\\b": "x" },
      "`s` holds a file whose name is not supported",
    ],
  ] as [string, Record<string, TestFile>, string][])(
    "refuses only the agent whose entry is %s, with %j",
    async (entry, files, message) => {
      const agents = await agentsOf({
        "shepod.yaml": `version: 2\nagents:\n  demo: ${entry}\n  other: { profile: base }\n`,
        ...files,
      });

      expect(agents.map((agent) => agent.result)).toEqual([
        { kind: "refused", message },
        expect.objectContaining({ kind: "ready" }),
      ]);
    },
  );

  it("refuses two skills of the same name, even when only the case differs", async () => {
    await expect(
      contentOf("{ profile: base, skills: [a, b] }", {
        "a/SKILL.md": skillDocument("java"),
        "b/SKILL.md": skillDocument("Java"),
      }),
    ).rejects.toThrow("`a` and `b` both hold a skill named `Java`");
    // Claude Code writes both names in the same way.
    await expect(
      contentOf("{ profile: base, skills: [a, b] }", {
        "a/SKILL.md": skillDocument("java.web"),
        "b/SKILL.md": skillDocument("java-web"),
      }),
    ).rejects.toThrow("`a` and `b` both hold a skill named `java-web`");
  });

  it("refuses two sub-agents of the same name", async () => {
    const document = "---\nname: a\ndescription: d\n---\n";

    await expect(
      contentOf("{ profile: p }", {
        "p/profile.yaml": PROFILE_TEXT,
        "p/agents/x.md": document,
        "p/agents/y.md": document,
      }),
    ).rejects.toThrow("`p/agents/x.md` and `p/agents/y.md` both hold a sub-agent named `a`");
  });

  it("bounds the number of files and their size, without reading them", async () => {
    const many: Record<string, TestFile> = { "s/SKILL.md": skillDocument("s") };
    for (let index = 0; index < 200; index += 1) {
      many[`s/${index}`] = "x";
    }
    const large = {
      "s/SKILL.md": skillDocument("s"),
      "s/a": Buffer.alloc(600_000),
      "s/b": Buffer.alloc(600_000),
    };

    await expect(contentOf("{ profile: base, skills: [s] }", many)).rejects.toThrow(
      "its profile and its skills hold more than 200 files",
    );
    await expect(contentOf("{ profile: base, skills: [s] }", large)).rejects.toThrow(
      "its profile and its skills hold more than 1 MiB",
    );
  });

  it("bounds the size of the sub-agents once read, which an alias makes larger than their files", async () => {
    const list = `[&tool ${"x".repeat(10_000)}${", *tool".repeat(60)}]`;
    const header = `description: d\ntools: ${list}\n---\n`;

    await expect(
      contentOf("{ profile: p }", {
        "p/profile.yaml": PROFILE_TEXT,
        "p/agents/a.md": `---\nname: a\n${header}`,
        "p/agents/b.md": `---\nname: b\n${header}`,
      }),
    ).rejects.toThrow("`p/agents/b.md`: the sub-agents hold more than 1 MiB");
  });

  it("ignores what no agent uses, even a link", async () => {
    const agents = await agentsOf({
      "shepod.yaml": "version: 2\nagents: { demo: { profile: base, skills: [s] } }",
      "s/SKILL.md": skillDocument("s"),
      "other/link": { link: "x" },
      vendor: { submodule: true },
    });

    expect(agents[0]?.result.kind).toBe("ready");
  });

  it("rejects when the repository can no longer be read, which is no fault of an agent", async () => {
    const tree = treeOf({ "shepod.yaml": "version: 2\nagents: {}" });
    const broken = { files: tree.files, read: () => Promise.reject(new Error("gone")) };

    await expect(readConfiguration(broken, COMMIT)).rejects.toThrow("gone");
  });

  it("reads each content once, and all those of an agent together: each read starts a program", async () => {
    const tree = treeOf({
      "shepod.yaml": [
        "version: 2",
        "agents:",
        "  one: { profile: p, skills: [skills] }",
        "  two: { profile: p, skills: [skills] }",
      ].join("\n"),
      "p/profile.yaml": PROFILE_TEXT,
      "p/SOUL.md": "Kind",
      "skills/a/SKILL.md": skillDocument("a"),
      "skills/b/SKILL.md": skillDocument("b"),
    });
    const read = vi.spyOn(tree, "read");

    const { agents } = await readConfiguration(tree, COMMIT);

    expect(agents.map((agent) => agent.result.kind)).toEqual(["ready", "ready"]);
    expect(read.mock.calls.map(([files]) => files.length)).toEqual([1, 4]);
  });

  it("refuses a skill whose folder is too deep to be shown", async () => {
    const deep = `${"d".repeat(255)}/${"d".repeat(255)}`;
    await expect(
      contentOf(`{ profile: base, skills: [${deep}] }`, {
        [`${deep}/one/SKILL.md`]: skillDocument("one"),
      }),
    ).rejects.toThrow("is too long a path");
  });
});
