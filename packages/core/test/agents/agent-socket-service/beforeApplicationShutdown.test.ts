import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";

import { AgentSocketService } from "../../../src/agents/agent-socket.service.ts";
import { AgentTurns } from "../../../src/agents/agent-turns.ts";
import { AgentRegistry } from "../../../src/agents/registry.ts";
import { ConversationsService } from "../../../src/conversations/conversations.service.ts";
import { TypeormConversationStore } from "../../../src/database/typeorm-conversation-store.ts";
import {
  agentTokens,
  closedPort,
  connectAgent,
  helloOf,
  InMemoryConversationStore,
  nextMessage,
  startCore,
} from "../../helpers.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentSocketService.beforeApplicationShutdown", () => {
  it("closes the agents' connections with goingAway when the core shuts down", async () => {
    const core = await startCore({
      registry: new AgentRegistry(agentTokens({ demo: "token-demo" })),
    });
    const port = core.app.get(AgentSocketService).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
      headers: { authorization: "Bearer token-demo" },
    });
    const closeCode = new Promise<number>((resolve) => {
      ws.on("close", (code) => {
        resolve(code);
      });
    });
    await new Promise<void>((resolve) => {
      ws.on("open", () => {
        ws.send(JSON.stringify(helloOf()));
      });
      ws.on("message", () => {
        resolve();
      });
    });
    await core.close();
    expect(await closeCode).toBe(1001);
  });

  it("runs after the conversations closed, which also come before the database", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const closeConversations = vi.spyOn(ConversationsService.prototype, "close");
    const closeSockets = vi.spyOn(AgentSocketService.prototype, "beforeApplicationShutdown");
    const closeDatabase = vi.spyOn(TypeormConversationStore.prototype, "close");
    const core = await startCore({
      // The real database module, which never reaches this Postgres.
      databaseHealth: undefined,
      conversationStore: undefined,
      databaseUrl: `postgres://shepod:shepod@127.0.0.1:${await closedPort()}/shepod`,
    });
    await core.close();
    expect(closeConversations).toHaveBeenCalledBefore(closeSockets);
    expect(closeConversations).toHaveBeenCalledBefore(closeDatabase);
  });

  it("records no failure for the turns whose sockets the shutdown closes", async () => {
    const conversationStore = new InMemoryConversationStore();
    const core = await startCore({
      registry: new AgentRegistry(agentTokens({ demo: "token-demo" })),
      conversationStore,
    });
    const port = core.app.get(AgentSocketService).port;
    const agent = await connectAgent(`ws://127.0.0.1:${port}`, "token-demo", helloOf(), true);
    const received = nextMessage(agent);
    const { id } = await core.app.get(ConversationsService).create("demo", "Hi");
    await received;
    const closed = new Promise((resolve) => {
      agent.once("close", resolve);
    });
    const disconnect = vi.spyOn(core.app.get(AgentTurns), "disconnect");
    await core.close();
    await closed;
    await vi.waitFor(() => {
      expect(disconnect).toHaveBeenCalled();
    });
    // Lets the work that a lost turn would queue reach the store.
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    expect(conversationStore.storedEvents(id).map((event) => event.kind)).toEqual([
      "user_message",
      "turn_started",
    ]);
  });
});
