import { SkillDocumentSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { skillDocument, startConfiguredCore, startCore, stopAfterTest } from "../helpers.ts";

describe("GET /api/configuration/skill", () => {
  it("answers the document of the skill according to the front-end contract", async () => {
    const { core, headers } = await startConfiguredCore("{}", {
      "skills/java/SKILL.md": skillDocument("java"),
    });
    const url = `${core.url}/api/configuration/skill?folder=skills%2Fjava`;
    const response = await fetch(url, { headers });

    expect(response.status).toBe(200);
    expect(SkillDocumentSchema.parse(await response.json())).toEqual({
      folder: "skills/java",
      document: skillDocument("java"),
    });
  });

  it("answers 404 without a skill that can be shown", async () => {
    const { core, headers } = await startConfiguredCore("{}", { "skills/bad/SKILL.md": "" });
    for (const query of ["", "?folder=skills/bad", "?folder=other", "?folder=a&folder=b"]) {
      const response = await fetch(`${core.url}/api/configuration/skill${query}`, { headers });
      expect(response.status).toBe(404);
    }
  });

  it("answers 401 without a session", async () => {
    const core = stopAfterTest(await startCore());

    expect((await fetch(`${core.url}/api/configuration/skill?folder=s`)).status).toBe(401);
  });
});
