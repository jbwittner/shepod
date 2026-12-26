import { describe, expect, it } from "vitest";

import { AgentTurns } from "../../../src/agents/agent-turns.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import type { ConfigurationService } from "../../../src/configuration/configuration.service.ts";
import {
  agentTokens,
  configurationUnderTest,
  fakeConnection,
  PROFILE_TEXT,
  profileWithSubagent,
  skillDocument,
  type TestFile,
  turnsUnderTest,
} from "../../helpers.ts";

/** The answer for an agent of Claude Code whose sub-agent uses gpt-5.5. */
const WRONG_MODEL = {
  kind: "refused",
  message:
    "The sub-agent `code-reviewer` uses the model `gpt-5.5`, which claude-code does not have.",
};

/** A repository of each setting that Codex cannot apply yet, alone in the profile "p". */
const CODEX_REFUSALS: [string, Record<string, TestFile>][] = [
  ["permissions: read-only", { "p/profile.yaml": `${PROFILE_TEXT}permissions: read-only\n` }],
  [
    "disable-model-invocation of the skill java",
    {
      "p/profile.yaml": PROFILE_TEXT,
      "p/skills/java/SKILL.md": skillDocument("java", "Java\ndisable-model-invocation: true"),
    },
  ],
  ["the sub-agents", profileWithSubagent("effort: low")],
];

/** The configuration of the agent "demo", already read, whose profile "p" holds these files. */
async function configurationOfFiles(
  files: Record<string, TestFile>,
): Promise<ConfigurationService> {
  const { service } = configurationUnderTest("{ demo: { profile: p } }", files);
  await service.check();
  return service;
}

/** The configuration of the agent "demo", already read, whose sub-agent has this line in its header. */
function configurationWithSubagent(line: string): Promise<ConfigurationService> {
  return configurationOfFiles(profileWithSubagent(line));
}

describe("AgentTurns.configurationOf", () => {
  it("gives the default settings without a repository", () => {
    const { turns } = turnsUnderTest();

    expect(turns.configurationOf("demo")).toEqual({ kind: "default" });
  });

  it("gives what the repository holds for this agent now, or why nothing is usable", async () => {
    const { service } = configurationUnderTest("{ demo: { profile: base } }");
    const { turns } = turnsUnderTest({}, service);
    expect(turns.configurationOf("demo")).toEqual({
      kind: "refused",
      message: "The configuration repository has not been read yet.",
    });

    await service.check();

    expect(turns.configurationOf("demo")).toMatchObject({ kind: "ready" });
    expect(turns.configurationOf("other")).toMatchObject({ kind: "refused" });
  });

  it("refuses a sub-agent whose model is of another provider than the agent's", async () => {
    const { turns } = turnsUnderTest({}, await configurationWithSubagent("model: gpt-5.5"));

    expect(turns.configurationOf("demo")).toEqual(WRONG_MODEL);
  });

  it.each(["model: opus", "model: claude-opus-5-6", "effort: low"])(
    "accepts a sub-agent of the same provider, or that names no model: %s",
    async (line) => {
      const { turns } = turnsUnderTest({}, await configurationWithSubagent(line));

      expect(turns.configurationOf("demo")).toMatchObject({ kind: "ready" });
    },
  );

  it("accepts any model for an agent that never connected: its provider is not known", async () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const turns = new AgentTurns(registry, await configurationWithSubagent("model: gpt-5.5"));

    expect(turns.configurationOf("demo")).toMatchObject({ kind: "ready" });
  });

  it("follows the last provider announced, also once the agent is offline", async () => {
    const service = await configurationWithSubagent("model: gpt-5.5");
    const { registry, turns, connection } = turnsUnderTest({}, service);
    registry.release("demo", connection);
    expect(turns.configurationOf("demo")).toEqual(WRONG_MODEL);

    registry.accept("demo", fakeConnection("i2", { provider: "codex" }));
    expect(turns.configurationOf("demo")).toEqual({
      kind: "refused",
      message: "Codex agents cannot apply the sub-agents yet.",
    });
  });

  it("accepts for a Codex agent a SOUL.md, skills and a limit of steps", async () => {
    const service = await configurationOfFiles({
      "p/profile.yaml": `${PROFILE_TEXT}maxTurns: 3\n`,
      "p/SOUL.md": "You are kind.",
      "p/skills/java/SKILL.md": skillDocument("java"),
    });

    expect(
      turnsUnderTest({ provider: "codex" }, service).turns.configurationOf("demo"),
    ).toMatchObject({ kind: "ready" });
  });

  it.each(CODEX_REFUSALS)(
    "refuses %s for a Codex agent, and not for a Claude Code one",
    async (setting, files) => {
      const service = await configurationOfFiles(files);

      expect(turnsUnderTest({ provider: "codex" }, service).turns.configurationOf("demo")).toEqual({
        kind: "refused",
        message: `Codex agents cannot apply ${setting} yet.`,
      });
      expect(turnsUnderTest({}, service).turns.configurationOf("demo")).toMatchObject({
        kind: "ready",
      });
    },
  );

  it("accepts a description, an effort and every right for a Codex agent", async () => {
    const profile = `${PROFILE_TEXT}description: Develops\npermissions: all\n`;
    const service = await configurationOfFiles({ "p/profile.yaml": profile });
    const { turns } = turnsUnderTest({ provider: "codex" }, service);

    expect(turns.configurationOf("demo")).toMatchObject({ kind: "ready" });
  });

  it("accepts a setting that Codex lacks for an agent that never connected", async () => {
    const registry = new AgentRegistry(agentTokens({ demo: "t" }));
    const service = await configurationOfFiles({
      "p/profile.yaml": PROFILE_TEXT,
      "p/SOUL.md": "You are kind.",
    });

    expect(new AgentTurns(registry, service).configurationOf("demo")).toMatchObject({
      kind: "ready",
    });
  });
});
