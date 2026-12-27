import { randomUUID } from "node:crypto";

import { ConversationSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type ConversationCore,
  postJson,
  type RunningCore,
  startConversationCore,
} from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

/** A core whose agent runs a turn while a message waits, with the URL that cancels it. */
type CoreWithWaiting = ConversationCore & {
  conversationId: string;
  runningId: string;
  waitingId: string;
  url: string;
};

/** Starts a core whose agent runs a turn, and sends a second message, which waits. */
async function startWithWaiting(): Promise<CoreWithWaiting> {
  const started = await startConversationCore();
  core = started.core;
  const conversations = `${started.core.url}/api/conversations`;
  const response = await postJson(conversations, started.headers, { agent: "demo", text: "One" });
  const { id } = ConversationSchema.parse(await response.json());
  await vi.waitFor(() => {
    expect(started.connection.send).toHaveBeenCalledOnce();
  });
  const runningId = started.store.storedEvents(id)[0]?.turnId ?? "";
  await postJson(`${conversations}/${id}/turns`, started.headers, { text: "Two" });
  const waitingId = started.store.storedEvents(id).at(-1)?.turnId ?? "";
  const url = `${conversations}/${id}/cancel`;
  return { ...started, conversationId: id, runningId, waitingId, url };
}

describe("POST /api/conversations/<id>/cancel", () => {
  it("cancels the message and answers 204, whatever the case of the ids", async () => {
    const { store, headers, conversationId, waitingId, url } = await startWithWaiting();
    const upperCaseUrl = url.replace(conversationId, conversationId.toUpperCase());
    const body = { turnId: waitingId.toUpperCase() };
    expect((await postJson(upperCaseUrl, headers, body)).status).toBe(204);
    expect(store.storedEvents(conversationId).at(-1)).toMatchObject({
      kind: "turn_cancelled",
      turnId: waitingId,
    });
  });

  it("answers 409 with turn_not_waiting for a message that has started, which goes on", async () => {
    const { connection, headers, runningId, url } = await startWithWaiting();
    const response = await postJson(url, headers, { turnId: runningId });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: "turn_not_waiting",
      message: "This message has started: stop the turn instead.",
    });
    expect(connection.send).toHaveBeenCalledOnce();
  });

  it("answers 400 to an invalid body or id", async () => {
    const { headers, waitingId, url, ...started } = await startWithWaiting();
    expect((await postJson(url, headers, {})).status).toBe(400);
    expect((await postJson(url, headers, { turnId: "not-a-uuid" })).status).toBe(400);
    const invalidUrl = `${started.core.url}/api/conversations/not-a-uuid/cancel`;
    expect((await postJson(invalidUrl, headers, { turnId: waitingId })).status).toBe(400);
  });

  it("answers 404 for an unknown conversation", async () => {
    const { headers, waitingId, ...started } = await startWithWaiting();
    const url = `${started.core.url}/api/conversations/${randomUUID()}/cancel`;
    expect((await postJson(url, headers, { turnId: waitingId })).status).toBe(404);
  });

  it("answers 401 without a session and 403 from another origin, and cancels nothing", async () => {
    const { store, headers, conversationId, waitingId, url, ...started } = await startWithWaiting();
    const body = { turnId: waitingId };
    expect((await postJson(url, { origin: started.core.url }, body)).status).toBe(401);
    const foreign = { ...headers, origin: "https://evil.example" };
    expect((await postJson(url, foreign, body)).status).toBe(403);
    expect(store.storedEvents(conversationId).at(-1)).toMatchObject({ kind: "user_message" });
  });

  it("answers 503 while the store is unavailable", async () => {
    const { store, headers, waitingId, url } = await startWithWaiting();
    store.failure = "before";
    expect((await postJson(url, headers, { turnId: waitingId })).status).toBe(503);
  });
});
