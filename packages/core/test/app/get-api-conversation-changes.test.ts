import { randomUUID } from "node:crypto";

import { ApiErrorSchema, ChangesSchema, ConversationPath } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";

import { AgentSocketService } from "../../src/agents/agent-socket.service.ts";
import {
  connectAgent,
  helloOf,
  newConversation,
  NO_CHANGES,
  type RunningCore,
  startConversationCore,
} from "../helpers.ts";

let core: RunningCore | undefined;
let agent: WebSocket | undefined;

afterEach(async () => {
  agent?.terminate();
  await core?.close();
  vi.restoreAllMocks();
});

describe("GET /api/conversations/<id>/changes", () => {
  it("answers what the agent says of the folder, then 409 once it is offline", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { store, headers, registry, connection, ...started } = await startConversationCore();
    core = started.core;
    registry.release("demo", connection);
    const { port } = core.app.get(AgentSocketService);
    const socket = await connectAgent(`ws://127.0.0.1:${port}`, "token-demo", helloOf(), true);
    agent = socket;
    const { id } = newConversation();
    await store.create({ ...newConversation(), id });
    socket.on("message", (data) => {
      // eslint-disable-next-line @typescript-eslint/no-base-to-string
      const request = JSON.parse(data.toString()) as { requestId: string; conversationId: string };
      expect(request.conversationId).toBe(id);
      const { requestId } = request;
      const result = { kind: "list", ...NO_CHANGES };
      socket.send(JSON.stringify({ type: "changes_answer", requestId, result }));
    });

    const response = await fetch(core.url + ConversationPath.changes(id), { headers });
    expect(response.status).toBe(200);
    expect(ChangesSchema.parse(await response.json())).toEqual(NO_CHANGES);

    socket.removeAllListeners("message");
    const waiting = fetch(core.url + ConversationPath.changes(id), { headers });
    await new Promise((resolve) => socket.once("message", resolve));
    socket.close();
    const refused = await waiting;
    expect(refused.status).toBe(409);
    expect(ApiErrorSchema.parse(await refused.json()).code).toBe("agent_offline");
  });

  it("answers 404 for an unknown conversation, 400 for a wrong id and 401 without a session", async () => {
    const { headers, ...started } = await startConversationCore();
    core = started.core;
    const unknown = core.url + ConversationPath.changes(randomUUID());
    expect((await fetch(unknown, { headers })).status).toBe(404);
    const wrong = core.url + ConversationPath.changes("..%2F");
    expect((await fetch(wrong, { headers })).status).toBe(400);
    expect((await fetch(unknown)).status).toBe(401);
  });
});
