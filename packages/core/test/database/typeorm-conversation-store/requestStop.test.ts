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

describe("TypeormConversationStore.requestStop", () => {
  it("marks the turn that runs, and only it", async () => {
    const input = newConversation();
    const nextId = randomUUID();
    await running.store.create(input);
    await running.store.addTurn(input.id, nextId, "Two");
    await running.store.startNextTurn(input.id);
    await running.store.requestStop(input.id, input.turnId);
    await running.store.requestStop(input.id, nextId);
    await running.store.requestStop(randomUUID(), input.turnId);
    const turns: unknown = await running.dataSource.query(
      "SELECT id, stop_requested FROM turns WHERE conversation_id = $1 ORDER BY message_number",
      [input.id],
    );
    expect(turns).toEqual([
      { id: input.turnId, stop_requested: true },
      { id: nextId, stop_requested: false },
    ]);
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().requestStop(randomUUID(), randomUUID())).rejects.toThrow(
      StoreUnavailableError,
    );
  });
});
