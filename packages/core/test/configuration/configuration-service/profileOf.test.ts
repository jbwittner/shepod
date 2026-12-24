import { AgentProfileSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { configurationUnderTest, PROFILE_TEXT, SETTINGS, skillDocument } from "../../helpers.ts";

describe("ConfigurationService.profileOf", () => {
  it("shows the settings, SOUL.md, the skills with their document, and the sub-agents", async () => {
    const { service } = configurationUnderTest("{ demo: { profile: p, skills: [s] } }", {
      "p/profile.yaml": PROFILE_TEXT,
      "p/SOUL.md": "Be kind.",
      "p/agents/a.md": "---\nname: reviewer\ndescription: Reviews\ntools: Read\n---\nReview.",
      "s/SKILL.md": skillDocument("java"),
      "s/run.sh": { script: "#!/bin/sh" },
    });
    await service.check();
    const profile = service.profileOf("demo");

    expect(AgentProfileSchema.parse(profile)).toEqual(profile);
    expect(profile).toEqual({
      name: "demo",
      settings: SETTINGS,
      soul: "Be kind.",
      skills: [
        {
          name: "java",
          description: "How to java",
          folder: "s",
          document: skillDocument("java"),
        },
      ],
      subagents: [{ name: "reviewer", description: "Reviews" }],
    });
  });

  it("gives nothing for an agent that is wrong, unknown, or not read yet", async () => {
    const { service } = configurationUnderTest("{ demo: { profile: p } }");

    expect(service.profileOf("demo")).toBeUndefined();
    await service.check();
    expect(service.profileOf("demo")).toBeUndefined();
    expect(service.profileOf("other")).toBeUndefined();
  });
});
