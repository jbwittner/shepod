import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { newConversation, type RunningStore, startStore } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await running.stop();
});

describe("TypeormConversationStore.requeue", () => {
  it("puts a turn that said nothing back at the head of the queue", async () => {
    const { store } = running;
    const { id, turnId } = await created();
    await store.addTurn(id, randomUUID(), "Two");
    await store.startNextTurn(id);
    await store.requeue(id, turnId);
    expect(await store.find(id)).toMatchObject({ state: "idle" });
    expect(await store.nextQueuedTurn(id)).toEqual({ turnId });
    expect(await store.startNextTurn(id)).toMatchObject({ turnId });
  });

  it("leaves alone a turn that said something, and one that ended", async () => {
    const { store } = running;
    const { id, turnId } = await created();
    await store.startNextTurn(id);
    await store.append(id, turnId, { kind: "context_lost" }, 1);
    await store.requeue(id, turnId);
    expect(await store.find(id)).toMatchObject({ state: "running" });
    await store.append(id, turnId, { kind: "completed" }, 2);
    await store.requeue(id, turnId);
    expect(await store.nextQueuedTurn(id)).toBeUndefined();
  });
});

/** Stores a conversation with one message that waits. */
async function created(): Promise<{ id: string; turnId: string }> {
  const input = newConversation();
  await running.store.create(input);
  return { id: input.id, turnId: input.turnId };
}
