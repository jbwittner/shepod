import { type AddressInfo, createServer } from "node:net";

import { TurnStartSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { AgentChanges } from "../../../src/agents/agent-changes.ts";
import { AgentDeletions } from "../../../src/agents/agent-deletions.ts";
import { AgentQuotas } from "../../../src/agents/agent-quotas.ts";
import { AgentSocketService } from "../../../src/agents/agent-socket.service.ts";
import type { AgentTurns } from "../../../src/agents/agent-turns.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { readConfig } from "../../../src/config/config.ts";
import { ConversationsService } from "../../../src/conversations/conversations.service.ts";
import {
  agentTokens,
  attachmentsUnderTest,
  connectAgent,
  exchange,
  helloOf,
  InMemoryConversationStore,
  InMemoryQuotaStore,
  nextMessage,
  type RunningCore,
  startCore,
} from "../../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("AgentSocketService.onApplicationBootstrap", () => {
  it("accepts an agent's hello on the agent port once the core started", async () => {
    core = await startCore({ registry: new AgentRegistry(agentTokens({ demo: "token-demo" })) });
    const port = core.app.get(AgentSocketService).port;
    const result = await exchange(`ws://127.0.0.1:${port}`, "token-demo", helloOf());
    expect(result.welcome).toMatchObject({ type: "welcome" });
  });

  it("runs a conversation's turn through the agent connected on this port", async () => {
    const conversationStore = new InMemoryConversationStore();
    core = await startCore({
      registry: new AgentRegistry(agentTokens({ demo: "token-demo" })),
      conversationStore,
    });
    const port = core.app.get(AgentSocketService).port;
    const agent = await connectAgent(`ws://127.0.0.1:${port}`, "token-demo", helloOf(), true);
    const received = nextMessage(agent);
    const { id } = await core.app.get(ConversationsService).create("demo", "Hi");
    const { turnId } = TurnStartSchema.parse(await received);
    const event = { kind: "completed" };
    agent.send(JSON.stringify({ type: "turn_event", turnId, sequence: 1, event }));
    await vi.waitFor(() => {
      expect(conversationStore.storedEvents(id).at(-1)).toMatchObject({ kind: "turn_completed" });
    });
    agent.close();
  });

  it.each([
    ["EADDRINUSE", "127.0.0.1"],
    // TEST-NET-1: no machine has this address.
    ["EADDRNOTAVAIL", "192.0.2.1"],
  ])(
    "rejects with %s when it cannot listen, instead of waiting for ever",
    async (code, address) => {
      const busy = createServer();
      await new Promise<void>((resolve) => {
        busy.listen(0, "127.0.0.1", resolve);
      });
      onTestFinished(() => {
        busy.close();
      });
      const { port } = busy.address() as AddressInfo;
      const config = readConfig({ SHEPOD_AGENT_PORT: String(port), SHEPOD_AGENT_ADDRESS: address });
      const registry = new AgentRegistry(new Map());
      const turns = { receive: () => {}, lose: () => {} } as unknown as AgentTurns;
      const changes = new AgentChanges(registry);
      const quotas = new AgentQuotas(registry, new InMemoryQuotaStore());
      const files = attachmentsUnderTest().service;
      const deletions = new AgentDeletions(registry, new InMemoryConversationStore());
      const service = new AgentSocketService(
        registry,
        config,
        turns,
        changes,
        quotas,
        files,
        deletions,
      );
      await expect(service.onApplicationBootstrap()).rejects.toMatchObject({ code });
    },
  );
});
