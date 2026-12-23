import { describe, expect, it } from "vitest";

import {
  PROFILE_BYTES_MAX,
  PROFILE_FILES_MAX,
  SOUL_MAX_LENGTH,
  type TurnConfiguration,
  TurnConfigurationSchema,
} from "../../../src/index.ts";

const FILE = { path: "skills/java/SKILL.md", content: "SGVsbG8=", isExecutable: false };
const SUBAGENT = { name: "reviewer", description: "Reviews", instructions: "You review." };
const CONFIGURATION: TurnConfiguration = {
  commit: "3f2a91c0d4e5f60718293a4b5c6d7e8f90a1b2c3",
  settings: { effort: "high", permissions: "all" },
  subagents: [SUBAGENT],
  files: [FILE],
};

/** Tells whether the schema accepts the configuration with these fields replaced. */
function isAccepted(fields: Record<string, unknown>): boolean {
  return TurnConfigurationSchema.safeParse({ ...CONFIGURATION, ...fields }).success;
}

describe("TurnConfigurationSchema", () => {
  it("accepts a configuration with and without a SOUL.md", () => {
    expect(TurnConfigurationSchema.parse(CONFIGURATION)).toEqual(CONFIGURATION);
    expect(isAccepted({ soul: "You are a developer." })).toBe(true);
  });

  it("refuses an unknown field, here and in a file", () => {
    expect(isAccepted({ token: "secret" })).toBe(false);
    expect(isAccepted({ files: [{ ...FILE, mode: 777 }] })).toBe(false);
  });

  it.each([{ provider: "claude" }, { model: "claude-opus-5-6" }])(
    "refuses %j in its settings",
    (setting) => {
      expect(isAccepted({ settings: { ...CONFIGURATION.settings, ...setting } })).toBe(false);
    },
  );

  it("requires the permissions, which an agent must never guess", () => {
    expect(isAccepted({ settings: {} })).toBe(false);
  });

  it.each(["", "main", "3f2a91c", "Z".repeat(40)])("refuses the commit %j", (commit) => {
    expect(isAccepted({ commit })).toBe(false);
  });

  it("refuses a file outside of the profile's folders, or that is not in base64", () => {
    expect(isAccepted({ files: [{ ...FILE, path: "../x" }] })).toBe(false);
    expect(isAccepted({ files: [{ ...FILE, content: "not base64!" }] })).toBe(false);
  });

  it("requires the sub-agents, each valid, and as many as the files at most", () => {
    expect(isAccepted({ subagents: undefined })).toBe(false);
    expect(isAccepted({ subagents: [{ ...SUBAGENT, tools: [] }] })).toBe(false);
    expect(isAccepted({ subagents: Array(PROFILE_FILES_MAX).fill(SUBAGENT) })).toBe(true);
    expect(isAccepted({ subagents: Array(PROFILE_FILES_MAX + 1).fill(SUBAGENT) })).toBe(false);
  });

  it("bounds SOUL.md, the number of files and the size of one", () => {
    const largest = Buffer.alloc(PROFILE_BYTES_MAX).toString("base64");

    expect([SOUL_MAX_LENGTH, PROFILE_FILES_MAX, PROFILE_BYTES_MAX]).toEqual([
      20_000, 200, 1_048_576,
    ]);
    expect(isAccepted({ soul: "a".repeat(SOUL_MAX_LENGTH + 1) })).toBe(false);
    expect(isAccepted({ files: Array(PROFILE_FILES_MAX).fill(FILE) })).toBe(true);
    expect(isAccepted({ files: Array(PROFILE_FILES_MAX + 1).fill(FILE) })).toBe(false);
    expect(isAccepted({ files: [{ ...FILE, content: largest }] })).toBe(true);
    expect(isAccepted({ files: [{ ...FILE, content: `${largest}AAAA` }] })).toBe(false);
  });
});
