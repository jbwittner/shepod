import { setTimeout } from "node:timers/promises";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { newConversation, openStore, type RunningStore, startStore } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await running.stop();
});

describe("TypeormConversationStore.close", () => {
  it("first waits for its listeners, which can still write", async () => {
    const input = newConversation();
    const { store, dataSource } = await openStore(running.url);
    store.onClosing(async () => {
      await setTimeout(20);
      await store.create(input);
    });
    await store.close();
    await dataSource.destroy();
    expect(await running.store.find(input.id)).toMatchObject({ id: input.id });
  });

  it("refuses the calls that follow", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.close();
    await expect(running.store.find(input.id)).rejects.toMatchObject({ code: "not_connected" });
  });
});
