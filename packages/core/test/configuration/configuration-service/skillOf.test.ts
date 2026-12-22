import { SkillDocumentSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { configurationUnderTest, skillDocument } from "../../helpers.ts";

describe("ConfigurationService.skillOf", () => {
  it("gives the document of the skill of this folder, whatever its name", async () => {
    const { service } = configurationUnderTest("{}", {
      "skills/a/SKILL.md": skillDocument("java", "First"),
      "skills/b/SKILL.md": skillDocument("java", "Second"),
    });
    await service.check();
    const skill = service.skillOf("skills/b");

    expect(SkillDocumentSchema.parse(skill)).toEqual(skill);
    expect(skill).toEqual({ folder: "skills/b", document: skillDocument("java", "Second") });
  });

  it("gives nothing for a skill that is wrong, unknown, or not read yet", async () => {
    const { service } = configurationUnderTest("{}", { "skills/a/SKILL.md": "Nothing" });

    expect(service.skillOf("skills/a")).toBeUndefined();
    await service.check();
    expect(service.skillOf("skills/a")).toBeUndefined();
    expect(service.skillOf("skills/b")).toBeUndefined();
  });
});
