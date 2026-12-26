import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  newConversation,
  openStore,
  type RunningStore,
  startDatabaseProxy,
  startStore,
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

describe("TypeormConversationStore.nextQueuedTurn", () => {
  it("gives the oldest message that waits with its model, and changes nothing", async () => {
    const input = newConversation({ model: "claude-opus-5-6" });
    await running.store.create(input);
    await running.store.addTurn(input.id, randomUUID(), "Two");
    const next = { turnId: input.turnId, model: "claude-opus-5-6" };
    expect(await running.store.nextQueuedTurn(input.id)).toEqual(next);
    expect(await running.store.nextQueuedTurn(input.id)).toEqual(next);
  });

  it("gives nothing while a turn runs, nor when no message waits", async () => {
    const input = newConversation();
    const nextId = randomUUID();
    await running.store.create(input);
    await running.store.addTurn(input.id, nextId, "Two");
    await running.store.startNextTurn(input.id);
    expect(await running.store.nextQueuedTurn(input.id)).toBeUndefined();
    await running.store.append(input.id, input.turnId, { kind: "completed" });
    expect(await running.store.nextQueuedTurn(input.id)).toEqual({ turnId: nextId });
    expect(await running.store.nextQueuedTurn(randomUUID())).toBeUndefined();
  });

  it("can always be read again: a failure never says that something may be stored", async () => {
    const proxy = await startDatabaseProxy(running.url);
    const { store, dataSource } = await openStore(proxy.url);
    proxy.holdNextCommit();
    await expect(store.nextQueuedTurn(randomUUID())).rejects.toMatchObject({ mayBeStored: false });
    await dataSource.destroy();
    proxy.close();
  });
});
