import { randomUUID } from "node:crypto";

import { ConversationPath, ConversationSchema } from "@jbwittner/shepod-common";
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

/** A core whose agent runs a turn of a conversation, with the URL of this one. */
type CoreWithConversation = ConversationCore & { id: string; url: string };

/** Starts a core and a conversation, whose turn runs. */
async function startWithConversation(): Promise<CoreWithConversation> {
  const started = await startConversationCore();
  core = started.core;
  const conversations = `${started.core.url}/api/conversations`;
  const response = await postJson(conversations, started.headers, { agent: "demo", text: "One" });
  const { id } = ConversationSchema.parse(await response.json());
  await vi.waitFor(() => {
    expect(started.connection.send).toHaveBeenCalledOnce();
  });
  return { ...started, id, url: started.core.url + ConversationPath.conversation(id) };
}

describe("DELETE /api/conversations/<id>", () => {
  it("answers 204, ends the streams, and has the agent stop then delete at once", async () => {
    const { store, headers, connection, id, url, ...started } = await startWithConversation();
    const stream = await fetch(started.core.url + ConversationPath.events(id), { headers });
    const upperCaseUrl = url.replace(id, id.toUpperCase());
    const response = await fetch(upperCaseUrl, { method: "DELETE", headers });
    expect(response.status).toBe(204);
    // Resolves once the core ends the stream.
    expect(await stream.text()).toContain("turn_started");
    expect(store.storedIds()).toEqual([]);
    await vi.waitFor(() => {
      const sent = vi.mocked(connection.send).mock.calls.map(([message]) => message);
      expect(sent.slice(1)).toMatchObject([
        { type: "turn_stop" },
        { type: "conversation_delete", conversationId: id },
      ]);
    });
    expect((await fetch(url, { headers })).status).toBe(404);
    expect((await fetch(url, { method: "DELETE", headers })).status).toBe(404);
  });

  it("answers 400 for a wrong id, and 404 for an unknown conversation", async () => {
    const { headers, ...started } = await startWithConversation();
    const conversations = `${started.core.url}/api/conversations`;
    const wrong = await fetch(`${conversations}/not-a-uuid`, { method: "DELETE", headers });
    expect(wrong.status).toBe(400);
    const unknown = await fetch(`${conversations}/${randomUUID()}`, { method: "DELETE", headers });
    expect(unknown.status).toBe(404);
  });

  it("answers 401 without a session and 403 from another origin, and deletes nothing", async () => {
    const { store, headers, id, url, ...started } = await startWithConversation();
    const { origin } = new URL(started.core.url);
    expect((await fetch(url, { method: "DELETE", headers: { origin } })).status).toBe(401);
    const foreign = { ...headers, origin: "https://evil.example" };
    expect((await fetch(url, { method: "DELETE", headers: foreign })).status).toBe(403);
    expect(store.storedIds()).toEqual([id]);
  });

  it("answers 503 while the store is unavailable", async () => {
    const { store, headers, url } = await startWithConversation();
    store.failure = "before";
    expect((await fetch(url, { method: "DELETE", headers })).status).toBe(503);
  });
});
