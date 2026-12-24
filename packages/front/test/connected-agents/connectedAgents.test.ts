import type { AgentSummary } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { connectedAgents } from "../../src/lib/connected-agents.ts";
import { COMMIT, configurationOf } from "../helpers.ts";

const DEMO: AgentSummary = { name: "demo", state: "online", models: [], agentVersion: "0.1.0" };
const NOT_LISTED = "`shepod.yaml` does not list this agent.";

describe("connectedAgents", () => {
  it("says of each agent that the repository lists it, offline or not", () => {
    const offline: AgentSummary = { name: "away", state: "offline", models: [] };
    const agents = [DEMO, offline];
    const configuration = configurationOf({
      agents: agents.map(({ name }) => ({ name, isKnown: true, skillFolders: [] })),
    });

    expect(connectedAgents(agents, configuration)).toEqual({
      problem: undefined,
      warningCount: 0,
      lines: [
        { name: "demo", agent: DEMO, note: "listed", isWarning: false },
        { name: "away", agent: offline, note: "listed", isWarning: false },
      ],
    });
  });

  it("warns of an agent that the repository keeps from working", () => {
    const stranger: AgentSummary = {
      name: "agent-3",
      state: "online",
      models: [],
      configurationError: NOT_LISTED,
    };

    expect(connectedAgents([DEMO, stranger], configurationOf())).toMatchObject({
      warningCount: 1,
      lines: [{ name: "demo" }, { name: "agent-3", note: NOT_LISTED, isWarning: true }],
    });
  });

  it("warns, after the others, of an agent of the repository that the core does not know", () => {
    const agents = [
      { name: "old", isKnown: false, skillFolders: [] },
      { name: "demo", isKnown: true, skillFolders: [] },
    ];

    expect(connectedAgents([DEMO], configurationOf({ agents }))).toMatchObject({
      warningCount: 1,
      lines: [
        { name: "demo" },
        {
          name: "old",
          agent: undefined,
          note: "Listed, but the core has no agent of this name.",
          isWarning: true,
        },
      ],
    });
  });

  it("says once what is wrong with the whole version", () => {
    const error = "`shepod.yaml` is missing";
    const agents = [DEMO, { ...DEMO, name: "other" }].map((agent) => ({
      ...agent,
      configurationError: error,
    }));
    const version = { commit: COMMIT, readAt: "2026-12-22T10:00:00.000Z", error };

    expect(connectedAgents(agents, configurationOf({ version, agents: [] }))).toMatchObject({
      problem: error,
      warningCount: 1,
      lines: [
        { name: "demo", note: "", isWarning: false },
        { name: "other", note: "", isWarning: false },
      ],
    });
  });

  it("says nothing of the repository when there is none, or before it is known", () => {
    const line = { name: "demo", agent: DEMO, note: "", isWarning: false };
    const expected = { problem: undefined, warningCount: 0, lines: [line] };

    expect(connectedAgents([DEMO], { agents: [], skills: [] })).toEqual(expected);
    expect(connectedAgents([DEMO], undefined)).toEqual(expected);
  });
});
