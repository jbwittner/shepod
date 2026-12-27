import { randomUUID } from "node:crypto";

import { CommandDetailsSchema, ConversationPath } from "@jbwittner/shepod-common";
import { afterEach, describe, expect, it } from "vitest";

import {
  commandEnd,
  commandStart,
  type InMemoryConversationStore,
  newConversation,
  type RunningCore,
  startConversationCore,
  startCore,
} from "../helpers.ts";

let core: RunningCore | undefined;

afterEach(async () => {
  await core?.close();
});

/** Stores a conversation whose third event starts a command, which ended; gives its id. */
async function storeCommand(store: InMemoryConversationStore): Promise<string> {
  const { id, turnId, ...input } = newConversation();
  await store.create({ id, turnId, ...input });
  await store.startNextTurn(id);
  await store.append(id, turnId, commandStart("one", "echo hello"));
  await store.append(id, turnId, commandEnd("one", "hello"));
  return id;
}

describe("GET /api/conversations/<id>/commands/<number>", () => {
  it("answers the command and its output according to the front-end contract", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const id = await storeCommand(store);
    const response = await fetch(core.url + ConversationPath.command(id, "3"), { headers });
    expect(response.status).toBe(200);
    expect(CommandDetailsSchema.parse(await response.json())).toEqual({
      command: { start: "echo hello", omitted: 0, end: "" },
      output: { start: "hello", omitted: 0, end: "" },
      exitCode: 0,
    });
  });

  it("answers 404 for an unknown conversation, and for an event that starts no tool", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    const id = await storeCommand(store);
    for (const path of [
      ConversationPath.command(randomUUID(), "3"),
      ConversationPath.command(id, "1"),
      ConversationPath.command(id, "99"),
    ]) {
      expect((await fetch(core.url + path, { headers })).status).toBe(404);
    }
  });

  it("answers 400 for an id or a number that is not one, without asking the store", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    store.failure = "before";
    for (const path of [
      ConversationPath.command("not-a-uuid", "3"),
      ...["0", "-1", "1.5", "abc", "1e3", "2147483648"].map((number) =>
        ConversationPath.command(randomUUID(), number),
      ),
    ]) {
      expect((await fetch(core.url + path, { headers })).status).toBe(400);
    }
  });

  it("answers 401 without a session", async () => {
    core = await startCore();
    const path = ConversationPath.command(randomUUID(), "3");
    expect((await fetch(core.url + path)).status).toBe(401);
  });

  it("answers 503 while the store is unavailable", async () => {
    const { store, headers, ...started } = await startConversationCore();
    core = started.core;
    store.failure = "before";
    const path = ConversationPath.command(randomUUID(), "3");
    expect((await fetch(core.url + path, { headers })).status).toBe(503);
  });
});
