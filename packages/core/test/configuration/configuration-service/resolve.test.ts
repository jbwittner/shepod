import { describe, expect, it } from "vitest";

import { ConfigurationService } from "../../../src/configuration/configuration.service.ts";
import {
  COMMIT,
  configurationUnderTest,
  InMemoryConfigurationStore,
  PROFILE_TEXT,
  SETTINGS,
  skillDocument,
} from "../../helpers.ts";

describe("ConfigurationService.resolve", () => {
  it("gives the default settings to every agent without a repository", () => {
    const service = new ConfigurationService(undefined, new InMemoryConfigurationStore());

    expect(service.resolve("demo")).toEqual({ kind: "default" });
  });

  it("refuses every agent until the repository is read", () => {
    expect(configurationUnderTest("{ demo: { profile: base } }").service.resolve("demo")).toEqual({
      kind: "refused",
      message: "The configuration repository has not been read yet.",
    });
  });

  it("gives an agent what it receives with a turn", async () => {
    const { service } = configurationUnderTest("{ demo: { profile: p, skills: [s] } }", {
      "p/profile.yaml": `${PROFILE_TEXT}permissions: read-only`,
      "p/SOUL.md": "Be kind.",
      "p/agents/a.md": "---\nname: reviewer\ndescription: Reviews\ntools: Read\n---\nReview.",
      "s/SKILL.md": skillDocument("java"),
    });
    await service.check();

    expect(service.resolve("demo")).toEqual({
      kind: "ready",
      configuration: {
        commit: COMMIT,
        settings: { ...SETTINGS, permissions: "read-only" },
        soul: "Be kind.",
        subagents: [
          { name: "reviewer", description: "Reviews", tools: "Read", instructions: "Review." },
        ],
        files: [
          {
            path: "skills/java/SKILL.md",
            content: Buffer.from(skillDocument("java")).toString("base64"),
            isExecutable: false,
          },
        ],
      },
    });
  });

  it("gives an agent without SOUL.md nor skill its settings", async () => {
    const { service } = configurationUnderTest("{ demo: { profile: base } }");
    await service.check();

    expect(service.resolve("demo")).toEqual({
      kind: "ready",
      configuration: { commit: COMMIT, settings: SETTINGS, subagents: [], files: [] },
    });
  });

  it("refuses an agent that is wrong or not listed, and only it", async () => {
    const { service } = configurationUnderTest("{ demo: { profile: base }, sre: { profile: p } }");
    await service.check();

    expect(service.resolve("demo").kind).toBe("ready");
    expect(service.resolve("sre")).toEqual({
      kind: "refused",
      message: "`p/profile.yaml` is missing",
    });
    expect(service.resolve("po")).toEqual({
      kind: "refused",
      message: "`shepod.yaml` does not list this agent.",
    });
  });

  it("refuses every agent when shepod.yaml is unusable", async () => {
    const { service } = configurationUnderTest("[]");
    await service.check();

    expect(service.resolve("demo")).toEqual({
      kind: "refused",
      message: "`shepod.yaml`: `agents` must be a group of settings",
    });
  });
});
