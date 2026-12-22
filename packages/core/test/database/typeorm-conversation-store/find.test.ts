import { randomUUID } from "node:crypto";

import { DataSource } from "typeorm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import { databaseOptions } from "../../../src/database/database-options.ts";
import { TypeormConversationStore } from "../../../src/database/typeorm-conversation-store.ts";
import { newConversation, type RunningStore, startStore, unconnectedStore } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await running.stop();
});

describe("TypeormConversationStore.find", () => {
  it("finds a conversation, running while one of its turns is", async () => {
    const input = newConversation();
    const { conversation } = await running.store.create(input);
    expect(await running.store.find(input.id)).toEqual(conversation);
    await running.store.startNextTurn(input.id);
    expect(await running.store.find(input.id)).toMatchObject({ id: input.id, state: "running" });
    await running.store.append(input.id, input.turnId, { kind: "completed" });
    expect(await running.store.find(input.id)).toMatchObject({ id: input.id, state: "idle" });
  });

  it("gives undefined for an unknown conversation", async () => {
    expect(await running.store.find(randomUUID())).toBeUndefined();
  });

  it("finds the data again after a new connection", async () => {
    const input = newConversation();
    const { conversation, event } = await running.store.create(input);
    const dataSource = new DataSource(databaseOptions(running.url));
    await dataSource.initialize();
    const reopened = new TypeormConversationStore(dataSource);
    await reopened.open("unused");
    const found = await reopened.find(input.id);
    const events = await reopened.eventsAfter(input.id, 0, 1);
    await dataSource.destroy();
    expect(found).toMatchObject({ id: conversation.id, title: conversation.title });
    expect(events).toEqual([event]);
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().find(randomUUID())).rejects.toThrow(StoreUnavailableError);
  });
});
