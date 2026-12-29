import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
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

describe("TypeormConversationStore.cancelQueued", () => {
  it("cancels a turn that waits, and stores its event with the next number", async () => {
    const { store } = running;
    const { id, turnId } = await created();
    const nextId = randomUUID();
    await store.addTurn(id, nextId, "Two");
    const event = await store.cancelQueued(id, nextId);
    expect(event).toMatchObject({ number: 3, turnId: nextId, kind: "turn_cancelled" });
    expect(await store.eventsAfter(id, 2, 10)).toEqual([event]);
    expect(await store.lastEventNumber(id)).toBe(3);
    expect(await statesOf(id)).toEqual([
      { id: turnId, state: "queued" },
      { id: nextId, state: "cancelled" },
    ]);
  });

  it("stores nothing for a turn that runs, then for the same one once it ended", async () => {
    const { store } = running;
    const { id, turnId } = await created();
    await store.startNextTurn(id);
    expect(await store.cancelQueued(id, turnId)).toBeUndefined();
    expect(await statesOf(id)).toEqual([{ id: turnId, state: "running" }]);
    await store.append(id, turnId, { kind: "completed" }, 1);
    expect(await store.cancelQueued(id, turnId)).toBeUndefined();
    expect(await statesOf(id)).toEqual([{ id: turnId, state: "completed" }]);
    expect(await store.lastEventNumber(id)).toBe(3);
  });

  it("stores nothing for a turn cancelled already", async () => {
    const { store } = running;
    const { id, turnId } = await created();
    await store.cancelQueued(id, turnId);
    expect(await store.cancelQueued(id, turnId)).toBeUndefined();
    expect(await store.lastEventNumber(id)).toBe(2);
  });

  it("stores nothing for a turn of another conversation, or an unknown one", async () => {
    const { store } = running;
    const { id, turnId } = await created();
    const other = await created();
    expect(await store.cancelQueued(other.id, turnId)).toBeUndefined();
    expect(await store.cancelQueued(randomUUID(), turnId)).toBeUndefined();
    expect(await store.cancelQueued(id, randomUUID())).toBeUndefined();
    expect(await statesOf(id)).toEqual([{ id: turnId, state: "queued" }]);
    expect(await store.lastEventNumber(id)).toBe(1);
    expect(await store.lastEventNumber(other.id)).toBe(1);
  });

  it("lets the message after it start, with its own text and no history", async () => {
    const { store } = running;
    const { id, turnId } = await created();
    const nextId = randomUUID();
    await store.addTurn(id, nextId, "Two");
    await store.cancelQueued(id, turnId);
    expect(await store.nextQueuedTurn(id)).toEqual({ turnId: nextId });
    expect(await store.startNextTurn(id)).toMatchObject({
      turnId: nextId,
      text: "Two",
      hasHistory: false,
      event: { number: 4 },
    });
  });

  it("leaves nothing to start nor to fail, and the conversation idle, once the last one is cancelled", async () => {
    const { store } = running;
    const { id, turnId } = await created();
    await store.cancelQueued(id, turnId);
    expect(await store.nextQueuedTurn(id)).toBeUndefined();
    expect(await store.startNextTurn(id)).toBeUndefined();
    expect(await store.failUnfinished("The agent left.", id)).toEqual([]);
    expect(await store.find(id)).toMatchObject({ state: "idle" });
  });

  it("cancels a turn put back in the queue", async () => {
    const { store } = running;
    const { id, turnId } = await created();
    await store.startNextTurn(id);
    await store.requeue(id, turnId);
    expect(await store.cancelQueued(id, turnId)).toMatchObject({
      number: 3,
      kind: "turn_cancelled",
    });
    expect(await store.startNextTurn(id)).toBeUndefined();
  });

  it("gives a turn to its start or to its cancel, never to both", async () => {
    const { store } = running;
    const { id, turnId } = await created();
    const [started, cancelled] = await Promise.all([
      store.startNextTurn(id),
      store.cancelQueued(id, turnId),
    ]);
    const isStarted = started !== undefined;
    const isCancelled = cancelled !== undefined;
    expect(isStarted).not.toBe(isCancelled);
    expect(await store.lastEventNumber(id)).toBe(2);
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().cancelQueued(randomUUID(), randomUUID())).rejects.toThrow(
      StoreUnavailableError,
    );
  });
});

/** Stores a conversation with one message that waits. */
async function created(): Promise<{ id: string; turnId: string }> {
  const input = newConversation();
  await running.store.create(input);
  return { id: input.id, turnId: input.turnId };
}

/** The states of the turns of this conversation, in the order of their messages. */
function statesOf(id: string): Promise<unknown> {
  return running.dataSource.query(
    "SELECT id, state FROM turns WHERE conversation_id = $1 ORDER BY message_number",
    [id],
  );
}
