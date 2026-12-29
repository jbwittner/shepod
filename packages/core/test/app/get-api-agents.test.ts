import { AgentListSchema, CLAUDE_CODE_MODELS } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import { AGENT_REGISTRY, AgentRegistry } from "../../src/agents/registry.ts";
import {
  agentTokens,
  DEFAULT_MODEL,
  fakeConnection,
  newConversation,
  PROFILE_TEXT,
  profileWithSubagent,
  type RunningCore,
  signIn,
  startConfiguredCore,
  startConversationCore,
  startCore,
} from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("GET /api/agents", () => {
  it("lists the agents according to the front-end contract", async () => {
    core = await startCore({ registry: new AgentRegistry(agentTokens({ demo: "token-demo" })) });
    const headers = await signIn(core);
    const response = await fetch(`${core.url}/api/agents`, { headers });
    expect(AgentListSchema.parse(await response.json())).toEqual({
      agents: [{ name: "demo", state: "offline", models: [] }],
    });
  });

  it("counts what each agent still has to delete", async () => {
    const { core: started, store, headers } = await startConversationCore();
    core = started;
    const input = newConversation({ agent: "away" });
    await store.create(input);
    await store.delete(input.id);
    const response = await fetch(`${core.url}/api/agents`, { headers });
    const [away, demo] = AgentListSchema.parse(await response.json()).agents;
    expect(away).toMatchObject({ name: "away", pendingDeletions: 1 });
    expect(demo).not.toHaveProperty("pendingDeletions");
  });

  it("gives what the repository says of each agent, or why it cannot be used", async () => {
    const { core: configured, headers } = await startConfiguredCore("{ demo: { profile: p } }", {
      "p/profile.yaml": `${PROFILE_TEXT}description: Writes Java`,
    });
    const response = await fetch(`${configured.url}/api/agents`, { headers });
    expect(AgentListSchema.parse(await response.json())).toEqual({
      agents: [
        {
          name: "away",
          state: "offline",
          models: [],
          configurationError: "`shepod.yaml` does not list this agent.",
        },
        { name: "demo", state: "offline", models: [], description: "Writes Java" },
      ],
    });
  });

  it("says why a sub-agent does not suit the provider that the agent announced", async () => {
    const { core: configured, headers } = await startConfiguredCore(
      "{ demo: { profile: p } }",
      profileWithSubagent("model: gpt-5.5"),
    );
    const registry = configured.app.get<AgentRegistry>(AGENT_REGISTRY);
    registry.accept("demo", fakeConnection("i1"));
    const response = await fetch(`${configured.url}/api/agents`, { headers });
    expect(AgentListSchema.parse(await response.json()).agents[1]).toMatchObject({
      name: "demo",
      configurationError:
        "The sub-agent `code-reviewer` uses the model `gpt-5.5`, which claude-code does not have.",
    });
  });

  it("says which setting a Codex agent cannot apply", async () => {
    const { core: configured, headers } = await startConfiguredCore("{ demo: { profile: p } }", {
      ...profileWithSubagent("maxTurns: 3"),
    });
    const registry = configured.app.get<AgentRegistry>(AGENT_REGISTRY);
    registry.accept("demo", fakeConnection("i1", { provider: "codex", model: "gpt-5.5" }));
    const response = await fetch(`${configured.url}/api/agents`, { headers });
    expect(AgentListSchema.parse(await response.json()).agents[1]).toMatchObject({
      name: "demo",
      configurationError: "Codex agents cannot apply maxTurns of the sub-agent code-reviewer yet.",
    });
  });

  it("gives the provider, the default model and the models of the agent, not its profile's", async () => {
    const { core: configured, headers } = await startConfiguredCore("{ demo: { profile: base } }");
    const registry = configured.app.get<AgentRegistry>(AGENT_REGISTRY);
    registry.accept("demo", fakeConnection("i1"));
    const response = await fetch(`${configured.url}/api/agents`, { headers });
    expect(AgentListSchema.parse(await response.json()).agents[1]).toMatchObject({
      name: "demo",
      provider: "claude-code",
      model: DEFAULT_MODEL,
      models: [...CLAUDE_CODE_MODELS],
    });
  });
});
