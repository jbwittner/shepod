import { randomUUID } from "node:crypto";

import { ConversationPath, FileDiffSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgentChanges } from "../../src/agents/agent-changes.ts";
import {
  lastChangesRequest,
  newConversation,
  type RunningCore,
  startConversationCore,
} from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("GET /api/conversations/<id>/changes/diff", () => {
  it("answers the diff of the file that the query names", async () => {
    const { store, headers, connection, ...started } = await startConversationCore();
    core = started.core;
    const { id } = newConversation();
    await store.create({ ...newConversation(), id });
    const file = { repository: "my shop", path: "a&b=#é.ts" };
    const reading = fetch(core.url + ConversationPath.fileDiff(id, file), { headers });
    await vi.waitFor(() => {
      expect(lastChangesRequest(connection)).toMatchObject({ conversationId: id, file });
    });
    const { requestId } = lastChangesRequest(connection);
    const diff = { text: "+a", isCut: false };
    const result = { kind: "diff", ...diff } as const;
    core.app.get(AgentChanges).receive(connection, { type: "changes_answer", requestId, result });
    const response = await reading;
    expect(response.status).toBe(200);
    expect(FileDiffSchema.parse(await response.json())).toEqual(diff);
  });

  it("answers 400 for a query that names no file, 404 for an unknown conversation and 401 without a session", async () => {
    const { headers, ...started } = await startConversationCore();
    core = started.core;
    const url = core.url + ConversationPath.diff(randomUUID());
    for (const query of ["", "?repository=", "?repository=&path=", "?repository=&path=a&path=b"]) {
      expect((await fetch(url + query, { headers })).status).toBe(400);
    }
    expect((await fetch(`${url}?repository=&path=a`, { headers })).status).toBe(404);
    const named = core.url + ConversationPath.fileDiff(randomUUID(), { repository: "", path: "a" });
    expect((await fetch(named)).status).toBe(401);
  });
});
