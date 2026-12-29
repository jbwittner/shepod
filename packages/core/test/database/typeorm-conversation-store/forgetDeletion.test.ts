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

describe("TypeormConversationStore.forgetDeletion", () => {
  it("forgets a deletion for its own agent only", async () => {
    const { store } = running;
    const input = newConversation({ agent: "demo" });
    await store.create(input);
    await store.delete(input.id);
    await store.forgetDeletion(input.id, "other");
    expect(await store.pendingDeletions()).toHaveLength(1);
    await store.forgetDeletion(input.id, "demo");
    expect(await store.pendingDeletions()).toEqual([]);
    await store.forgetDeletion(input.id, "demo");
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().forgetDeletion(randomUUID(), "demo")).rejects.toThrow(
      StoreUnavailableError,
    );
  });
});
