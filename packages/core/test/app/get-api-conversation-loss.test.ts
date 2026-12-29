import { randomUUID } from "node:crypto";

import {
  ApiErrorSchema,
  ConversationPath,
  LossRequestSchema,
  LossSchema,
} from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebSocket } from "ws";

import { AgentSocketService } from "../../src/agents/agent-socket.service.ts";
import {
  connectAgent,
  helloOf,
  newConversation,
  type RunningCore,
  startConversationCore,
} from "../helpers.ts";

/** What the agent finds in the folder. */
const LOSS = {
  repositories: [
    { path: "shop", counts: { uncommittedFiles: 3, unpushedCommits: 2, stashes: 1 } },
    { path: "broken" },
  ],
  omittedRepositories: 0,
  looseFiles: 12,
  isSearchCut: false,
};

let core: RunningCore | undefined;
let agent: WebSocket | undefined;

afterEach(async () => {
  agent?.terminate();
  await core?.close();
  vi.restoreAllMocks();
});

describe("GET /api/conversations/<id>/loss", () => {
  it("answers what the agent counts, then 409 once it is offline or removed", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { store, headers, registry, connection, ...started } = await startConversationCore();
    core = started.core;
    registry.release("demo", connection);
    const { port } = core.app.get(AgentSocketService);
    const socket = await connectAgent(`ws://127.0.0.1:${port}`, "token-demo", helloOf(), true);
    agent = socket;
    const { id } = newConversation();
    await store.create({ ...newConversation(), id, agent: "demo" });
    socket.on("message", (data) => {
      // eslint-disable-next-line @typescript-eslint/no-base-to-string
      const { requestId } = LossRequestSchema.parse(JSON.parse(data.toString()));
      const result = { kind: "loss", ...LOSS };
      socket.send(JSON.stringify({ type: "loss_answer", requestId, result }));
    });
    const response = await fetch(core.url + ConversationPath.loss(id), { headers });
    expect(response.status).toBe(200);
    expect(LossSchema.parse(await response.json())).toEqual(LOSS);

    for (const [name, code] of [
      ["away", "agent_offline"],
      ["gone", "agent_removed"],
    ] as const) {
      const other = newConversation({ agent: name });
      await store.create(other);
      const refused = await fetch(core.url + ConversationPath.loss(other.id), { headers });
      expect(refused.status).toBe(409);
      expect(ApiErrorSchema.parse(await refused.json()).code).toBe(code);
    }
  });

  it("answers 404 for an unknown conversation, 400 for a wrong id and 401 without a session", async () => {
    const { headers, ...started } = await startConversationCore();
    core = started.core;
    const unknown = core.url + ConversationPath.loss(randomUUID());
    expect((await fetch(unknown, { headers })).status).toBe(404);
    const wrong = core.url + ConversationPath.loss("..%2F");
    expect((await fetch(wrong, { headers })).status).toBe(400);
    expect((await fetch(unknown)).status).toBe(401);
  });
});
