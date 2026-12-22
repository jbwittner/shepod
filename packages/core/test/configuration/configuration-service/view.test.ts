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

    expect(service.view(["demo"])).toEqual({ agents: [] });
  });

  it("shows the known agents before anything is read", () => {
    expect(configurationUnderTest("{ demo: { profile: base } }").service.view(["demo"])).toEqual({
      repository: REPOSITORY,
      agents: [
        {
          name: "demo",
          isKnown: true,
          skillFolders: [],
          error: "The configuration repository has not been read yet.",
        },
      ],
    });
  });

  it("shows the matrix, then the known agents that shepod.yaml does not list", async () => {
    const { service } = configurationUnderTest(
      "{ dev: { profile: p, skills: [s] }, stranger: { profile: base } }",
      { "p/profile.yaml": PROFILE_TEXT, "s/SKILL.md": skillDocument("java") },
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
        {
          name: "po",
          isKnown: true,
          skillFolders: [],
          error: "`shepod.yaml` does not list this agent.",
        },
      ],
    });
  });

  it("gives the error of the whole version", async () => {
    const { service } = configurationUnderTest("[]");
    await service.check();

    expect(service.view(["demo"])).toMatchObject({
      version: { error: "`shepod.yaml`: `agents` must be a group of settings" },
      agents: [{ name: "demo" }],
    });
  });
});
