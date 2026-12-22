import { SentTurnStartSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentSocketService } from "../../../src/agents/agent-socket.service.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { ConversationsService } from "../../../src/conversations/conversations.service.ts";
import {
  agentTokens,
  connectAgent,
  exchange,
  helloOf,
  InMemoryConversationStore,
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
    const { turnId } = SentTurnStartSchema.parse(await received);
    const event = { kind: "completed" };
    agent.send(JSON.stringify({ type: "turn_event", turnId, event }));
    await vi.waitFor(() => {
      expect(conversationStore.storedEvents(id).at(-1)).toMatchObject({ kind: "turn_completed" });
    });
    agent.close();
  });
});
