import { randomUUID } from "node:crypto";

import { ConversationSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import {
  newConversation,
  type RunningCore,
  signIn,
  startConversationCore,
  startCore,
} from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

describe("GET /api/conversations/<id>", () => {
  it("answers the conversation according to the front-end contract", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const input = newConversation({ title: "First" });
    await store.create(input);
    const response = await fetch(`${core.url}/api/conversations/${input.id}`, { headers });
    expect(response.status).toBe(200);
    expect(ConversationSchema.parse(await response.json())).toMatchObject({
      id: input.id,
      title: "First",
    });
  });

  it("answers 404 for an unknown conversation", async () => {
    const { headers, ...started } = await startConversationCore();
    core = started.core;
    const response = await fetch(`${core.url}/api/conversations/${randomUUID()}`, { headers });
    expect(response.status).toBe(404);
  });

  it("answers 400 for an id that is not a UUID, without asking the store", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    store.failure = "before";
    const response = await fetch(`${core.url}/api/conversations/not-a-uuid`, { headers });
    expect(response.status).toBe(400);
  });

  it("answers 401 without a session", async () => {
    core = await startCore();
    expect((await fetch(`${core.url}/api/conversations/${randomUUID()}`)).status).toBe(401);
  });

  it("answers 503 while the store is unavailable", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    store.failure = "before";
    const response = await fetch(`${core.url}/api/conversations/${randomUUID()}`, { headers });
    expect(response.status).toBe(503);
  });

  it("answers 503 before Postgres first answers", async () => {
    core = await startCore({ conversationStore: undefined, databaseHealth: undefined });
    const headers = await signIn(core);
    const response = await fetch(`${core.url}/api/conversations/${randomUUID()}`, { headers });
    expect(response.status).toBe(503);
  });
});
