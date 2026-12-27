import { describe, expect, it } from "vitest";

import { type ProviderSettings, type Subagent, unsupportedSetting } from "../../../src/index.ts";

const PLAIN: ProviderSettings = {
  settings: { effort: "max", permissions: "all", description: "Develops" },
  subagents: [],
  files: [],
};

const READ_ONLY: Partial<ProviderSettings> = {
  settings: { effort: "low", permissions: "read-only" },
};

/** A profile whose second sub-agent has these fields. */
function withSubagent(fields: Partial<Subagent>): Partial<ProviderSettings> {
  const plain: Subagent = { name: "tester", description: "Tests", instructions: "" };
  return { subagents: [plain, { ...plain, name: "reviewer", ...fields }] };
}

const LIMITED = withSubagent({ tools: "Read", maxTurns: 3 });

/** A profile with a skill "java" of this header. */
function withSkill(header: string, path = "skills/java/SKILL.md"): Partial<ProviderSettings> {
  return { files: [{ path, content: btoa(`${header}\nBody`), isExecutable: false }] };
}

const USER_ONLY = withSkill("---\nname: java\ndisable-model-invocation: true\n---");
const USER_ONLY_NAME = "disable-model-invocation of the skill java";

const refusals: [string, Partial<ProviderSettings>][] = [
  ["permissions: read-only", READ_ONLY],
  [USER_ONLY_NAME, USER_ONLY],
  ["tools of the sub-agent reviewer", LIMITED],
  ["tools of the sub-agent reviewer", withSubagent({ tools: [] })],
  ["disallowedTools of the sub-agent reviewer", withSubagent({ disallowedTools: ["Bash"] })],
  ["maxTurns of the sub-agent reviewer", withSubagent({ maxTurns: 3 })],
  ["skills of the sub-agent reviewer", withSubagent({ skills: "java" })],
  ...[
    "enabled",
    "max_threads",
    "max_concurrent_threads_per_session",
    "max_depth",
    "default_subagent_model",
    "default_subagent_reasoning_effort",
    "job_max_runtime_seconds",
    "interrupt_message",
  ].map((name): [string, Partial<ProviderSettings>] => [
    `a sub-agent named ${name}`,
    withSubagent({ name }),
  ]),
];

describe("unsupportedSetting", () => {
  it.each(refusals)("names %s for codex, and never for claude-code", (name, settings) => {
    const configuration = { ...PLAIN, ...settings };
    expect(unsupportedSetting("codex", configuration)).toBe(name);
    expect(unsupportedSetting("claude-code", configuration)).toBeUndefined();
  });

  it("finds nothing in a profile with a SOUL.md, skills, a limit of steps, sub-agents and every right", () => {
    const configuration: ProviderSettings = {
      ...PLAIN,
      ...withSkill("---\nname: java\ndescription: Writes Java\n---"),
      ...withSubagent({ model: "gpt-6-sol", effort: "low" }),
      settings: { effort: "max", permissions: "all", maxTurns: 3 },
      soul: "You are kind.",
    };
    expect(unsupportedSetting("codex", configuration)).toBeUndefined();
  });

  it.each([
    "---\r\ndisable-model-invocation: yes\r\n---",
    '\u00ef\u00bb\u00bf---\n"disable-model-invocation" : "true"\n---',
    "---\n{ name: java, disable-model-invocation: true }\n---",
    "---\ndisable-model-invocation:\n---",
  ])("refuses a skill reserved to the user however it is written: %j", (header) => {
    expect(unsupportedSetting("codex", { ...PLAIN, ...withSkill(header) })).toBe(USER_ONLY_NAME);
  });

  it.each([
    withSkill("---\nname: java\ndisable-model-invocation: false\n---"),
    withSkill("---\nname: java\n---\ndisable-model-invocation: true"),
    withSkill("disable-model-invocation: true"),
    withSkill("---\ndisable-model-invocation: true\n---", "skills/java/examples/SKILL.md"),
  ])("accepts a skill whose own header reserves nothing", (settings) => {
    expect(unsupportedSetting("codex", { ...PLAIN, ...settings })).toBeUndefined();
  });

  it("gives the first of several settings, in a fixed order", () => {
    const all = { ...PLAIN, ...LIMITED, ...USER_ONLY };
    expect(unsupportedSetting("codex", { ...all, ...READ_ONLY })).toBe("permissions: read-only");
    expect(unsupportedSetting("codex", all)).toBe(USER_ONLY_NAME);
  });
});
