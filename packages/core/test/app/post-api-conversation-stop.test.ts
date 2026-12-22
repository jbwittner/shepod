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

/** Starts a core whose agent runs a turn, with the URL that stops it. */
async function startWithTurn(): Promise<ConversationCore & { turnId: string; url: string }> {
  const started = await startConversationCore();
  core = started.core;
  const conversations = `${started.core.url}/api/conversations`;
  const response = await postJson(conversations, started.headers, { agent: "demo", text: "Hi" });
  const { id } = ConversationSchema.parse(await response.json());
  await vi.waitFor(() => {
    expect(started.connection.send).toHaveBeenCalledOnce();
  });
  const turnId = started.store.storedEvents(id)[0]?.turnId ?? "";
  return { ...started, turnId, url: `${conversations}/${id}/stop` };
}

describe("POST /api/conversations/<id>/stop", () => {
  it("asks the agent to stop the turn and answers 202, whatever the case of the ids", async () => {
    const { connection, headers, turnId, url } = await startWithTurn();
    const upperCaseUrl = url.replace(/[^/]+(?=\/stop$)/, (id) => id.toUpperCase());
    const body = { turnId: turnId.toUpperCase() };
    expect((await postJson(upperCaseUrl, headers, body)).status).toBe(202);
    expect(connection.send).toHaveBeenLastCalledWith({ type: "turn_stop", turnId });
  });

  it("answers 202 and stops nothing when that turn is not running", async () => {
    const { connection, headers, url } = await startWithTurn();
    expect((await postJson(url, headers, { turnId: randomUUID() })).status).toBe(202);
    expect(connection.send).toHaveBeenCalledOnce();
  });

  it("answers 400 to an invalid body or id", async () => {
    const { headers, turnId, url, ...started } = await startWithTurn();
    expect((await postJson(url, headers, {})).status).toBe(400);
    expect((await postJson(url, headers, { turnId: "not-a-uuid" })).status).toBe(400);
    const invalidUrl = `${started.core.url}/api/conversations/not-a-uuid/stop`;
    expect((await postJson(invalidUrl, headers, { turnId })).status).toBe(400);
  });

  it("answers 404 for an unknown conversation", async () => {
    const { headers, turnId, ...started } = await startWithTurn();
    const url = `${started.core.url}/api/conversations/${randomUUID()}/stop`;
    expect((await postJson(url, headers, { turnId })).status).toBe(404);
  });

  it("answers 401 without a session and 403 from another origin, and stops nothing", async () => {
    const { connection, headers, turnId, url, ...started } = await startWithTurn();
    expect((await postJson(url, { origin: started.core.url }, { turnId })).status).toBe(401);
    const foreign = { ...headers, origin: "https://evil.example" };
    expect((await postJson(url, foreign, { turnId })).status).toBe(403);
    expect(connection.send).toHaveBeenCalledOnce();
  });

  it("answers 503 while the store is unavailable, for a turn that is not running", async () => {
    const { store, headers, url } = await startWithTurn();
    store.failure = "before";
    expect((await postJson(url, headers, { turnId: randomUUID() })).status).toBe(503);
  });
});
