import { describe, expect, it } from "vitest";

import {
  PROFILE_BYTES_MAX,
  type Subagent,
  SUBAGENT_NAMES_MAX,
  SubagentSchema,
} from "../../../src/index.ts";

const SUBAGENT: Subagent = {
  name: "reviewer",
  description: "Reviews",
  tools: ["Read", "Grep"],
  disallowedTools: "Bash, Write",
  model: "opus",
  effort: "low",
  maxTurns: 5,
  skills: "java",
  instructions: "You review.",
};

/** Tells whether the schema accepts the valid sub-agent with these fields replaced. */
function isAccepted(fields: Record<string, unknown>): boolean {
  return SubagentSchema.safeParse({ ...SUBAGENT, ...fields }).success;
}

describe("SubagentSchema", () => {
  it("accepts a sub-agent with every field, or with only those it must have", () => {
    const { name, description } = SUBAGENT;

    expect(SubagentSchema.parse(SUBAGENT)).toEqual(SUBAGENT);
    expect(SubagentSchema.safeParse({ name, description, instructions: "" }).success).toBe(true);
  });

  it("requires the instructions, which the versions stored by an earlier core lack", () => {
    expect(isAccepted({ instructions: undefined })).toBe(false);
  });

  it("refuses an unknown field: a misspelled limit would give it every tool", () => {
    expect(isAccepted({ tool: "Read" })).toBe(false);
  });

  it.each(["", " ", [], [" "]])("refuses the tools %j, which could mean every tool", (tools) => {
    expect(isAccepted({ tools })).toBe(false);
    expect(isAccepted({ disallowedTools: tools })).toBe(false);
  });

  it.each(["../x", "a/b", "", "a b", "a".repeat(65)])("refuses the name %j", (name) => {
    expect(isAccepted({ name })).toBe(false);
  });

  it("bounds the lists of names and the instructions", () => {
    expect(isAccepted({ tools: "a".repeat(SUBAGENT_NAMES_MAX) })).toBe(true);
    expect(isAccepted({ tools: "a".repeat(SUBAGENT_NAMES_MAX + 1) })).toBe(false);
    expect(isAccepted({ skills: Array(SUBAGENT_NAMES_MAX + 1).fill("a") })).toBe(false);
    expect(isAccepted({ instructions: "a".repeat(PROFILE_BYTES_MAX) })).toBe(true);
    expect(isAccepted({ instructions: "a".repeat(PROFILE_BYTES_MAX + 1) })).toBe(false);
  });
});
