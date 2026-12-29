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

describe("TypeormConversationStore.pendingDeletions", () => {
  it("gives the deleted conversations with their agents, the oldest first", async () => {
    const { store } = running;
    expect(await store.pendingDeletions()).toEqual([]);
    const inputs = ["b", "a", "b"].map((agent) => newConversation({ agent }));
    for (const input of inputs) {
      await store.create(input);
      await store.delete(input.id);
    }
    expect(await store.pendingDeletions()).toEqual(
      inputs.map(({ id, agent }) => ({ conversationId: id, agent })),
    );
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().pendingDeletions()).rejects.toThrow(StoreUnavailableError);
  });
});
