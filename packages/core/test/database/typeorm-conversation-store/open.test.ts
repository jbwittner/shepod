import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TypeormConversationStore } from "../../../src/database/typeorm-conversation-store.ts";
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

describe("TypeormConversationStore.open", () => {
  it("fails the turns a previous run left, and only then accepts calls", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    const next = new TypeormConversationStore(running.dataSource);
    await expect(next.find(input.id)).rejects.toMatchObject({ code: "not_connected" });
    const opening = next.open("The core restarted, turn lost.");
    await expect(next.find(input.id)).rejects.toMatchObject({ code: "not_connected" });
    await opening;
    expect(await next.eventsAfter(input.id, 2, 10)).toMatchObject([
      { number: 3, kind: "turn_failed", message: "The core restarted, turn lost." },
    ]);
  });

  it("stays closed when the recovery fails", async () => {
    const store = new TypeormConversationStore(running.dataSource);
    await running.dataSource.query("ALTER TABLE turns RENAME TO turns_away");
    await expect(store.open("Lost.")).rejects.toMatchObject({ code: "42P01" });
    await expect(store.list()).rejects.toMatchObject({ code: "not_connected" });
    await running.dataSource.query("ALTER TABLE turns_away RENAME TO turns");
    await store.open("Lost.");
    expect(await store.list()).not.toEqual([]);
  });
});
