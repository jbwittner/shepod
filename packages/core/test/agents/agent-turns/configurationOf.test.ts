import { describe, expect, it } from "vitest";

import { AgentTurns } from "../../../src/agents/agent-turns.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import type { ConfigurationService } from "../../../src/configuration/configuration.service.ts";
import {
  agentTokens,
  configurationUnderTest,
  fakeConnection,
  profileWithSubagent,
  turnsUnderTest,
} from "../../helpers.ts";

/** The answer for an agent of Claude Code whose sub-agent uses gpt-5.5. */
const WRONG_MODEL = {
  kind: "refused",
  message:
    "The sub-agent `code-reviewer` uses the model `gpt-5.5`, which claude-code does not have.",
};

/** The configuration of the agent "demo", already read, whose sub-agent has this line in its header. */
async function configurationWithSubagent(line: string): Promise<ConfigurationService> {
  const { service } = configurationUnderTest("{ demo: { profile: p } }", profileWithSubagent(line));
  await service.check();
  return service;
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
    expect(turns.configurationOf("demo")).toMatchObject({ kind: "ready" });
  });
});
