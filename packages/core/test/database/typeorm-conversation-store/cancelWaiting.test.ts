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

describe("TypeormConversationStore.cancelWaiting", () => {
  it("cancels every message that waits, the newest first, and leaves the running turn", async () => {
    const { store } = running;
    const { id, turnId } = await started();
    const waiting = [randomUUID(), randomUUID(), randomUUID()] as const;
    for (const waitingId of waiting) {
      await store.addTurn(id, waitingId, "Next");
    }
    const events = await store.cancelWaiting(id, turnId);
    const cancelled = { kind: "turn_cancelled", stopOf: turnId };
    expect(events).toMatchObject([
      { ...cancelled, number: 6, turnId: waiting[2] },
      { ...cancelled, number: 7, turnId: waiting[1] },
      { ...cancelled, number: 8, turnId: waiting[0] },
    ]);
    expect(await store.eventsAfter(id, 5, 10)).toEqual(events);
    expect(await store.lastEventNumber(id)).toBe(8);
    expect(await statesOf(id)).toEqual([
      { id: turnId, state: "running" },
      ...waiting.map((waitingId) => ({ id: waitingId, state: "cancelled" })),
    ]);
  });

  it("gives nothing, and stores nothing, when no message waits", async () => {
    const { store } = running;
    const { id, turnId } = await started();
    expect(await store.cancelWaiting(id, turnId)).toEqual([]);
    expect(await store.cancelWaiting(randomUUID(), turnId)).toEqual([]);
    expect(await store.lastEventNumber(id)).toBe(2);
  });

  it("leaves the messages of the other conversations", async () => {
    const { store } = running;
    const { id, turnId } = await started();
    const other = newConversation();
    await store.create(other);
    expect(await store.cancelWaiting(id, turnId)).toEqual([]);
    expect(await statesOf(other.id)).toEqual([{ id: other.turnId, state: "queued" }]);
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().cancelWaiting(randomUUID(), randomUUID())).rejects.toThrow(
      StoreUnavailableError,
    );
  });
});

/** Stores a conversation whose only turn runs. */
async function started(): Promise<{ id: string; turnId: string }> {
  const input = newConversation();
  await running.store.create(input);
  await running.store.startNextTurn(input.id);
  return { id: input.id, turnId: input.turnId };
}

/** The states of the turns of this conversation, in the order of their messages. */
function statesOf(id: string): Promise<unknown> {
  return running.dataSource.query(
    "SELECT id, state FROM turns WHERE conversation_id = $1 ORDER BY message_number",
    [id],
  );
}
