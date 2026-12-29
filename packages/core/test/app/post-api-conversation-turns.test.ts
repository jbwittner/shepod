import { randomUUID } from "node:crypto";

import {
  ApiErrorSchema,
  ATTACHMENT_SIZE_MAX,
  AttachmentSchema,
  ConversationSchema,
} from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import { AGENT_REGISTRY, type AgentRegistry } from "../../src/agents/registry.ts";
import {
  type ConversationCore,
  fakeConnection,
  newConversation,
  postAttachment,
  postJson,
  type RunningCore,
  startConfiguredCore,
  startConversationCore,
  turnAttachment,
} from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

/** Starts a core that stores one conversation of this agent, whose turns' URL is given. */
async function startWithConversation(
  agent: string,
): Promise<ConversationCore & { id: string; url: string }> {
  const started = await startConversationCore();
  core = started.core;
  const { id } = newConversation();
  await started.store.create(newConversation({ id, agent }));
  return { ...started, id, url: `${started.core.url}/api/conversations/${id}/turns` };
}

describe("POST /api/conversations/<id>/turns", () => {
  it("stores the message and answers 202", async () => {
    const { store, headers, id, url } = await startWithConversation("demo");
    expect((await postJson(url, headers, { text: "Next" })).status).toBe(202);
    expect(store.storedEvents(id)[1]).toMatchObject({ kind: "user_message", text: "Next" });
  });

  it("changes the model of the conversation, and goes back to the agent's default", async () => {
    const configured = await startConfiguredCore("{ demo: { profile: base } }");
    const registry = configured.core.app.get<AgentRegistry>(AGENT_REGISTRY);
    registry.accept("demo", fakeConnection("i1"));
    const { headers } = configured;
    const list = `${configured.core.url}/api/conversations`;
    const created = await postJson(list, headers, { agent: "demo", text: "One" });
    const { id } = ConversationSchema.parse(await created.json());
    const chosen = { text: "Two", model: "claude-haiku-5-5" };
    expect((await postJson(`${list}/${id}/turns`, headers, chosen)).status).toBe(202);
    const changed = await fetch(`${list}/${id}`, { headers });
    expect(ConversationSchema.parse(await changed.json()).model).toBe("claude-haiku-5-5");
    expect((await postJson(`${list}/${id}/turns`, headers, { text: "Three" })).status).toBe(202);
    const restored = await fetch(`${list}/${id}`, { headers });
    expect(ConversationSchema.parse(await restored.json())).not.toHaveProperty("model");
  });

  it("accepts the longest message, even when JSON escapes it", async () => {
    const { headers, url } = await startWithConversation("demo");
    const text = `a${"\u0001".repeat(19_999)}`;
    expect((await postJson(url, headers, { text })).status).toBe(202);
  });

  it("answers 400 to an invalid body or id, and stores nothing", async () => {
    const { store, headers, id, url, ...started } = await startWithConversation("demo");
    expect((await postJson(url, headers, { text: "" })).status).toBe(400);
    const invalidUrl = `${started.core.url}/api/conversations/not-a-uuid/turns`;
    expect((await postJson(invalidUrl, headers, { text: "Hi" })).status).toBe(400);
    expect(store.storedEvents(id)).toHaveLength(1);
  });

  it("answers 404 for an unknown conversation", async () => {
    const { headers, ...started } = await startWithConversation("demo");
    const url = `${started.core.url}/api/conversations/${randomUUID()}/turns`;
    expect((await postJson(url, headers, { text: "Hi" })).status).toBe(404);
  });

  it("answers 409 with the reason when the agent is offline, and stores nothing", async () => {
    const { store, headers, id, url } = await startWithConversation("away");
    const response = await postJson(url, headers, { text: "Hi" });
    expect(response.status).toBe(409);
    expect(ApiErrorSchema.parse(await response.json()).code).toBe("agent_offline");
    expect(store.storedEvents(id)).toHaveLength(1);
  });

  it("answers 401 without a session and 403 from another origin, and stores nothing", async () => {
    const { store, headers, id, url, ...started } = await startWithConversation("demo");
    const body = { text: "Hi" };
    expect((await postJson(url, { origin: started.core.url }, body)).status).toBe(401);
    const foreign = { ...headers, origin: "https://evil.example" };
    expect((await postJson(url, foreign, body)).status).toBe(403);
    expect(store.storedEvents(id)).toHaveLength(1);
  });

  it("sends the files that the message names, and shows them in its event", async () => {
    const { store, headers, id, url, ...started } = await startWithConversation("demo");
    const sent = await postAttachment(started.core.url, headers, "a.log", Buffer.from("content"));
    const attachment = AttachmentSchema.parse(await sent.json());
    const body = { text: "See it", attachments: [attachment.id.toUpperCase()] };
    expect((await postJson(url, headers, body)).status).toBe(202);
    expect(store.storedEvents(id)[1]).toMatchObject({ attachments: [attachment] });
  });

  it("answers 409 for a file that the core does not have, and stores nothing", async () => {
    const { store, headers, id, url } = await startWithConversation("demo");
    const response = await postJson(url, headers, { text: "Hi", attachments: [randomUUID()] });
    expect(response.status).toBe(409);
    expect(ApiErrorSchema.parse(await response.json()).code).toBe("attachment_missing");
    expect(store.storedEvents(id)).toHaveLength(1);
  });

  it("answers 413 for files that are too large together, and stores nothing", async () => {
    const { store, headers, id, url } = await startWithConversation("demo");
    const files = Array.from({ length: 3 }, () => turnAttachment({ size: ATTACHMENT_SIZE_MAX }));
    for (const file of files) {
      await store.attachments.create(file, Buffer.from("content"));
    }
    const body = { text: "Hi", attachments: files.map((file) => file.id) };
    expect((await postJson(url, headers, body)).status).toBe(413);
    expect(store.storedEvents(id)).toHaveLength(1);
  });

  it("answers 503 while the store is unavailable, and stores nothing", async () => {
    const { store, headers, id, url } = await startWithConversation("demo");
    store.failure = "before";
    expect((await postJson(url, headers, { text: "Hi" })).status).toBe(503);
    expect(store.storedEvents(id)).toHaveLength(1);
  });
});
