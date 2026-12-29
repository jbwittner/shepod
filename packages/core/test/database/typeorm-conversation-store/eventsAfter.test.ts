import { randomUUID } from "node:crypto";

import { ConversationEventSchema } from "@jbwittner/shepod-common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import {
  newConversation,
  openStore,
  type RunningStore,
  startDatabaseProxy,
  startStore,
  unconnectedStore,
} from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await running.stop();
});

describe("TypeormConversationStore.eventsAfter", () => {
  it("gives the events after a number, in order and within the limit", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    await running.store.append(input.id, input.turnId, { kind: "text_delta", text: "Hi" });
    const started = { kind: "tool_started", toolUseId: "t1", name: "Read", summary: "a" } as const;
    await running.store.append(input.id, input.turnId, started);
    const all = await running.store.eventsAfter(input.id, 0, 10);
    expect(all.map((event) => ConversationEventSchema.parse(event).kind)).toEqual([
      "user_message",
      "turn_started",
      "text",
      "tool_started",
    ]);
    expect(await running.store.eventsAfter(input.id, 1, 2)).toEqual(all.slice(1, 3));
    expect(await running.store.eventsAfter(input.id, 4, 10)).toEqual([]);
  });

  it("gives nothing for an unknown conversation", async () => {
    expect(await running.store.eventsAfter(randomUUID(), 0, 10)).toEqual([]);
  });

  it("can always be read again: a failure never says that something may be stored", async () => {
    const proxy = await startDatabaseProxy(running.url);
    const { store, dataSource } = await openStore(proxy.url);
    proxy.holdNextCommit();
    await expect(store.eventsAfter(randomUUID(), 0, 10)).rejects.toMatchObject({
      mayBeStored: false,
    });
    await dataSource.destroy();
    proxy.close();
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().eventsAfter(randomUUID(), 0, 10)).rejects.toThrow(
      StoreUnavailableError,
    );
  });
});
