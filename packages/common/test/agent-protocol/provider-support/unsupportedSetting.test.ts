import { describe, expect, it } from "vitest";

import { type ProviderSettings, unsupportedSetting } from "../../../src/index.ts";

const PLAIN: ProviderSettings = {
  settings: { effort: "max", permissions: "all", description: "Develops" },
  subagents: [],
  files: [],
};

const READ_ONLY: Partial<ProviderSettings> = {
  settings: { effort: "low", permissions: "read-only" },
};
const MAX_TURNS: Partial<ProviderSettings> = {
  settings: { effort: "low", permissions: "all", maxTurns: 3 },
};
const SOUL: Partial<ProviderSettings> = { soul: "You are kind." };
const SKILLS: Partial<ProviderSettings> = {
  files: [{ path: "skills/java/SKILL.md", content: "", isExecutable: false }],
};
const SUBAGENTS: Partial<ProviderSettings> = {
  subagents: [{ name: "reviewer", description: "Reviews", instructions: "" }],
};

const refusals: [string, Partial<ProviderSettings>][] = [
  ["permissions: read-only", READ_ONLY],
  ["maxTurns", MAX_TURNS],
  ["SOUL.md", SOUL],
  ["the skills", SKILLS],
  ["the sub-agents", SUBAGENTS],
];

describe("unsupportedSetting", () => {
  it.each(refusals)("names %s for codex, and never for claude-code", (name, settings) => {
    const configuration = { ...PLAIN, ...settings };
    expect(unsupportedSetting("codex", configuration)).toBe(name);
    expect(unsupportedSetting("claude-code", configuration)).toBeUndefined();
  });

  it("finds nothing in a profile with a description, an effort and every right", () => {
    expect(unsupportedSetting("codex", PLAIN)).toBeUndefined();
  });

  it("gives the first of several settings, in a fixed order", () => {
    const rest = { ...SOUL, ...SKILLS, ...SUBAGENTS };
    const readOnly: ProviderSettings["settings"] = {
      effort: "low",
      permissions: "read-only",
      maxTurns: 3,
    };
    expect(unsupportedSetting("codex", { ...PLAIN, ...rest, settings: readOnly })).toBe(
      "permissions: read-only",
    );
    expect(unsupportedSetting("codex", { ...PLAIN, ...rest, ...MAX_TURNS })).toBe("maxTurns");
    expect(unsupportedSetting("codex", { ...PLAIN, ...rest })).toBe("SOUL.md");
    expect(unsupportedSetting("codex", { ...PLAIN, ...SKILLS, ...SUBAGENTS })).toBe("the skills");
  });
});
