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

describe("TypeormConversationStore.lastEventNumber", () => {
  it("gives the number of the last event, 0 for an unknown conversation", async () => {
    const input = newConversation();
    await running.store.create(input);
    expect(await running.store.lastEventNumber(input.id)).toBe(1);
    await running.store.startNextTurn(input.id);
    expect(await running.store.lastEventNumber(input.id)).toBe(2);
    expect(await running.store.lastEventNumber(randomUUID())).toBe(0);
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().lastEventNumber(randomUUID())).rejects.toThrow(
      StoreUnavailableError,
    );
  });
});
