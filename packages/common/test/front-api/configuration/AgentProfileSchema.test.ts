import { describe, expect, it } from "vitest";

import { type AgentProfile, AgentProfileSchema } from "../../../src/index.ts";

const PROFILE: AgentProfile = {
  name: "dev-java",
  settings: { provider: "claude", model: "claude-opus-5-6", effort: "high", permissions: "all" },
  soul: "You are a developer.",
  skills: [
    {
      name: "conventions",
      description: "How we write Java",
      folder: "skills/java/conventions",
      document: "---\nname: conventions\n---\n",
    },
  ],
  subagents: [{ name: "reviewer", description: "Reviews the code" }],
};

describe("AgentProfileSchema", () => {
  it("accepts a profile", () => {
    expect(AgentProfileSchema.parse(PROFILE)).toEqual(PROFILE);
  });

  it("refuses an unknown field", () => {
    expect(AgentProfileSchema.safeParse({ ...PROFILE, files: [] }).success).toBe(false);
  });
});
