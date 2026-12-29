import { randomUUID } from "node:crypto";

import { LossRequestSchema } from "@jbwittner/shepod-common";
import { describe, expect, it, vi } from "vitest";

import { AgentChanges } from "../../../src/agents/agent-changes.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { agentTokens, changesUnderTest } from "../../helpers.ts";

const CONVERSATION = randomUUID();

/** What a folder without anything to lose gives. */
const NOTHING = { repositories: [], omittedRepositories: 0, looseFiles: 0, isSearchCut: false };

describe("AgentChanges.loss", () => {
  it("asks the agent, and gives its answer", async () => {
    const { changes, connection } = changesUnderTest();
    const asked = changes.loss("demo", CONVERSATION);
    const sent = vi.mocked(connection.send).mock.lastCall?.[0];
    const { requestId, conversationId } = LossRequestSchema.parse(sent);
    expect(conversationId).toBe(CONVERSATION);
    const result = { kind: "loss", ...NOTHING } as const;
    changes.receive(connection, { type: "loss_answer", requestId, result });
    expect(await asked).toEqual(NOTHING);
  });

  it("asks nothing of an agent of the previous version, which would ignore it", async () => {
    const { changes, connection } = changesUnderTest({ protocolVersion: 11 });
    await expect(changes.loss("demo", CONVERSATION)).rejects.toMatchObject({
      reason: { code: "agent_needs_update", message: expect.stringContaining("lost") as string },
    });
    expect(connection.send).not.toHaveBeenCalled();
  });

  it("says that the agent is offline, or was removed from the core", async () => {
    const changes = new AgentChanges(new AgentRegistry(agentTokens({ demo: "token-demo" })));
    await expect(changes.loss("demo", CONVERSATION)).rejects.toMatchObject({
      reason: { code: "agent_offline" },
    });
    await expect(changes.loss("gone", CONVERSATION)).rejects.toMatchObject({
      reason: { code: "agent_removed" },
    });
  });

  it("refuses with the reason of the agent, and an answer of another kind", async () => {
    const { changes, connection } = changesUnderTest();
    for (const result of [
      { kind: "failed", reason: "no_git" },
      { kind: "diff", text: "", isCut: false },
    ] as const) {
      const asked = changes.loss("demo", CONVERSATION);
      const sent = vi.mocked(connection.send).mock.lastCall?.[0];
      const { requestId } = LossRequestSchema.parse(sent);
      changes.receive(connection, { type: "changes_answer", requestId, result });
      await expect(asked).rejects.toMatchObject({ reason: { code: "changes_unavailable" } });
    }
  });
});
