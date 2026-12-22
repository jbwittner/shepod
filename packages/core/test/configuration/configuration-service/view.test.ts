import { ConfigurationSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { ConfigurationService } from "../../../src/configuration/configuration.service.ts";
import {
  COMMIT,
  configurationUnderTest,
  InMemoryConfigurationStore,
  PROFILE_TEXT,
  REPOSITORY,
  skillDocument,
} from "../../helpers.ts";

describe("ConfigurationService.view", () => {
  it("holds no repository when there is none", () => {
    const service = new ConfigurationService(undefined, new InMemoryConfigurationStore());

    expect(service.view(["demo"])).toEqual({ agents: [], skills: [] });
  });

  it("lists nothing before anything is read", () => {
    expect(configurationUnderTest("{ demo: { profile: base } }").service.view(["demo"])).toEqual({
      repository: REPOSITORY,
      agents: [],
      skills: [],
    });
  });

  it("shows the agents of shepod.yaml only, and the skills without their documents", async () => {
    const { service } = configurationUnderTest(
      "{ dev: { profile: p, skills: [s] }, stranger: { profile: base } }",
      {
        "p/profile.yaml": PROFILE_TEXT,
        "s/SKILL.md": skillDocument("java"),
        "skills/b/SKILL.md": "",
      },
    );
    await service.check();
    const view = service.view(["dev", "po"]);

    expect(ConfigurationSchema.parse(view)).toEqual(view);
    expect(view).toEqual({
      repository: REPOSITORY,
      version: { commit: COMMIT, readAt: expect.any(String) as string },
      lastCheck: { at: expect.any(String) as string },
      agents: [
        { name: "dev", isKnown: true, profile: "p", skillFolders: ["s"] },
        { name: "stranger", isKnown: false, profile: "base", skillFolders: [] },
      ],
      skills: [
        { folder: "s", name: "java", description: "How to java", users: ["dev"] },
        {
          folder: "skills/b",
          name: "b",
          error: "`skills/b/SKILL.md`: `description` is missing",
          users: [],
        },
      ],
    });
    expect(service.resolve("po")).toEqual({
      kind: "refused",
      message: "`shepod.yaml` does not list this agent.",
    });
  });

  it("says that the list of skills is cut", async () => {
    const files = Object.fromEntries(
      Array.from({ length: 201 }, (_, index) => [`skills/s${index}/SKILL.md`, skillDocument("s")]),
    );
    const { service } = configurationUnderTest("{}", files);
    await service.check();

    expect(service.view([]).isSkillListCut).toBe(true);
  });

  it("gives the error of the whole version", async () => {
    const { service } = configurationUnderTest("[]");
    await service.check();

    expect(service.view(["demo"])).toMatchObject({
      version: { error: "`shepod.yaml`: `agents` must be a group of settings" },
      agents: [],
      skills: [],
    });
  });
});
