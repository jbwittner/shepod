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

describe("TypeormConversationStore.close", () => {
  it("refuses the calls that follow", async () => {
    const input = newConversation();
    await running.store.create(input);
    running.store.close();
    await expect(running.store.find(input.id)).rejects.toMatchObject({ code: "not_connected" });
  });
});
