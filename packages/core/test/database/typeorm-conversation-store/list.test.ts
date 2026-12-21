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

/** Waits for the clock to move, so that two dates differ. */
async function nextMillisecond(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 5);
  });
}

describe("TypeormConversationStore.list", () => {
  it("lists the most recently active first, with their state", async () => {
    const older = newConversation({ title: "Older" });
    const newer = newConversation({ title: "Newer" });
    await running.store.create(older);
    await nextMillisecond();
    await running.store.create(newer);
    const before = await running.store.list();
    expect(before.map((conversation) => conversation.title)).toEqual(["Newer", "Older"]);
    await nextMillisecond();
    await running.store.startNextTurn(older.id);
    const after = await running.store.list();
    expect(after).toMatchObject([
      { title: "Older", state: "running" },
      { title: "Newer", state: "idle" },
    ]);
  });

  it("lists at most 500 conversations", async () => {
    await running.dataSource.query(
      `INSERT INTO conversations (id, agent, title, last_event_number, created_at, updated_at)
       SELECT gen_random_uuid(), 'demo', 'Old', 0, 'epoch', 'epoch' FROM generate_series(1, 501)`,
    );
    const conversations = await running.store.list();
    expect(conversations).toHaveLength(500);
    expect(conversations[0]?.title).toBe("Older");
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().list()).rejects.toThrow(StoreUnavailableError);
  });
});
