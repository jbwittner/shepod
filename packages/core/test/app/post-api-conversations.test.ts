import { ApiErrorSchema, AttachmentSchema, ConversationSchema } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AGENT_REGISTRY, type AgentRegistry } from "../../src/agents/registry.ts";
import {
  fakeConnection,
  postAttachment,
  postJson,
  type RunningCore,
  SETTINGS,
  startConfiguredCore,
  startConversationCore,
} from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
  vi.restoreAllMocks();
});

describe("POST /api/conversations", () => {
  it("creates the conversation, answers 201 with it, and gives its turn to the agent", async () => {
    const { store, connection, headers, ...started } = await startConversationCore();
    core = started.core;
    const body = { agent: "demo", text: "Hello\nagent" };
    const response = await postJson(`${core.url}/api/conversations`, headers, body);
    expect(response.status).toBe(201);
    const conversation = ConversationSchema.parse(await response.json());
    expect(conversation).toMatchObject({ agent: "demo", title: "Hello" });
    expect(store.storedIds()).toEqual([conversation.id]);
    await vi.waitFor(() => {
      expect(connection.send).toHaveBeenCalledWith(
        expect.objectContaining({ conversationId: conversation.id, text: "Hello\nagent" }),
      );
    });
  });

  it.each([
    ["without a text", { agent: "demo" }],
    ["with a blank text", { agent: "demo", text: " \n" }],
    ["with a text of 20,001 characters", { agent: "demo", text: "a".repeat(20_001) }],
    ["with an unknown field", { agent: "demo", text: "Hi", extra: true }],
    ["with a malformed model", { agent: "demo", text: "Hi", model: "--help" }],
  ])("answers 400 to a body %s, and stores nothing", async (_case, body) => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const response = await postJson(`${core.url}/api/conversations`, headers, body);
    expect(response.status).toBe(400);
    expect(store.storedIds()).toEqual([]);
  });

  it("answers with the chosen model, and gives it to the turn", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const configured = await startConfiguredCore("{ demo: { profile: base } }");
    const connection = fakeConnection("i1");
    configured.core.app.get<AgentRegistry>(AGENT_REGISTRY).accept("demo", connection);
    const url = `${configured.core.url}/api/conversations`;
    const body = { agent: "demo", text: "Hi", model: "claude-haiku-5-5" };
    const response = await postJson(url, configured.headers, body);
    expect(response.status).toBe(201);
    const conversation = ConversationSchema.parse(await response.json());
    expect(conversation.model).toBe("claude-haiku-5-5");
    await vi.waitFor(() => {
      expect(vi.mocked(connection.send).mock.calls[0]?.[0]).toMatchObject({
        model: "claude-haiku-5-5",
        configuration: { settings: SETTINGS },
      });
    });
  });

  it("answers 409 to a model that the agent does not offer, and stores nothing", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const body = { agent: "demo", text: "Hi", model: "gpt-5.5" };
    const response = await postJson(`${core.url}/api/conversations`, headers, body);
    expect(response.status).toBe(409);
    expect(ApiErrorSchema.parse(await response.json())).toEqual({
      code: "model_not_offered",
      message: 'The agent "demo" does not offer the model gpt-5.5.',
    });
    expect(store.storedIds()).toEqual([]);
  });

  it("answers 400 to malformed JSON, without quoting it", async () => {
    const { headers, ...started } = await startConversationCore();
    core = started.core;
    const response = await fetch(`${core.url}/api/conversations`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: "private words",
    });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("private");
  });

  it.each([
    ["four-byte characters", "\u{1F600}".repeat(10_000)],
    ["three-byte characters", "\u4E2D".repeat(20_000)],
    ["characters that JSON escapes", `a${"\u0001".repeat(19_999)}`],
  ])("accepts the longest message, made of %s", async (_case, text) => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const response = await postJson(`${core.url}/api/conversations`, headers, {
      agent: "demo",
      text,
    });
    expect(response.status).toBe(201);
    expect(store.storedEvents(store.storedIds()[0] ?? "")[0]).toMatchObject({ text });
  });

  it("answers 404 for an agent the core does not know, and stores nothing", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const body = { agent: "nobody", text: "Hi" };
    const response = await postJson(`${core.url}/api/conversations`, headers, body);
    expect(response.status).toBe(404);
    expect(store.storedIds()).toEqual([]);
  });

  it.each([
    ["agent_offline", "away", {}],
    ["agent_not_ready", "demo", { missing: ["SHEPOD_CLAUDE_OAUTH_TOKEN"] }],
    ["agent_needs_update", "demo", { protocolVersion: 1 }],
  ])("answers 409 with the code %s, and stores nothing", async (code, agent, overrides) => {
    const { store, headers, ...started } = await startConversationCore(overrides);
    core = started.core;
    const body = { agent, text: "Hi" };
    const response = await postJson(`${core.url}/api/conversations`, headers, body);
    expect(response.status).toBe(409);
    expect(ApiErrorSchema.parse(await response.json()).code).toBe(code);
    expect(store.storedIds()).toEqual([]);
  });

  it("answers 401 without a session and 403 from another origin, and stores nothing", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const url = `${core.url}/api/conversations`;
    const body = { agent: "demo", text: "Hi" };
    expect((await postJson(url, { origin: core.url }, body)).status).toBe(401);
    const foreign = { ...headers, origin: "https://evil.example" };
    expect((await postJson(url, foreign, body)).status).toBe(403);
    expect(store.storedIds()).toEqual([]);
  });

  it("sends the files that the message names, or answers 409 when one is missing", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const sent = await postAttachment(core.url, headers, "a.log", Buffer.from("content"));
    const attachment = AttachmentSchema.parse(await sent.json());
    const url = `${core.url}/api/conversations`;
    const body = { agent: "demo", text: "See it", attachments: [attachment.id] };
    const { id } = ConversationSchema.parse(await (await postJson(url, headers, body)).json());
    expect(store.storedEvents(id)[0]).toMatchObject({ attachments: [attachment] });
    // It belongs to the first conversation now.
    const response = await postJson(url, headers, body);
    expect(response.status).toBe(409);
    const refusal = ApiErrorSchema.parse(await response.json());
    expect(refusal.code).toBe("attachment_elsewhere");
    expect(refusal.message).toContain(attachment.name);
    expect(store.storedIds()).toEqual([id]);
  });

  it("answers 503 while the store is unavailable, quoting the text nowhere", async () => {
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    store.failure = "before";
    const body = { agent: "demo", text: "private words" };
    const response = await postJson(`${core.url}/api/conversations`, headers, body);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private");
    expect(JSON.stringify(output.mock.calls)).not.toContain("private");
  });
});
