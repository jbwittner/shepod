import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import { newConversation, type RunningStore, startStore, unconnectedStore } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

/** Most connections that the core opens. */
const POOL_SIZE = 20;

let running: RunningStore;

beforeAll(async () => {
  running = await startStore();
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(async () => {
  await running.stop();
});

describe("TypeormConversationStore.addTurn", () => {
  it("adds the message as the next event, as a turn that waits", async () => {
    const input = newConversation();
    await running.store.create(input);
    await running.store.startNextTurn(input.id);
    const turnId = randomUUID();
    const event = await running.store.addTurn(input.id, turnId, "And then?");
    expect(event).toMatchObject({ number: 3, turnId, kind: "user_message", text: "And then?" });
    expect(await running.store.append(input.id, turnId, { kind: "completed" })).toBeUndefined();
  });

  it("gives the conversation the model of its last message, or none again", async () => {
    const input = newConversation({ model: "claude-sonnet-5-6" });
    await running.store.create(input);
    await running.store.addTurn(input.id, randomUUID(), "Cheaper", "claude-haiku-5-5");
    expect(await running.store.find(input.id)).toMatchObject({ model: "claude-haiku-5-5" });
    await running.store.addTurn(input.id, randomUUID(), "As the profile says");
    expect(await running.store.find(input.id)).not.toHaveProperty("model");
  });

  it("numbers concurrent messages without gaps", async () => {
    const input = newConversation();
    await running.store.create(input);
    const added = Array.from({ length: 20 }, () =>
      running.store.addTurn(input.id, randomUUID(), "Again"),
    );
    const numbers = (await Promise.all(added)).map((event) => event.number);
    expect(numbers.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 2));
  });

  it("rejects a message to an unknown conversation", async () => {
    await expect(running.store.addTurn(randomUUID(), randomUUID(), "Hello")).rejects.toThrow(
      StoreUnavailableError,
    );
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().addTurn(randomUUID(), randomUUID(), "Hello")).rejects.toThrow(
      StoreUnavailableError,
    );
  });

  it("says that a message was not stored when every connection is busy", async () => {
    const input = newConversation();
    await running.store.create(input);
    const busy = Array.from({ length: POOL_SIZE }, () => running.dataSource.createQueryRunner());
    await Promise.all(busy.map((queryRunner) => queryRunner.connect()));
    const adding = running.store.addTurn(input.id, randomUUID(), "Too busy");
    await expect(adding).rejects.toMatchObject({ mayBeStored: false });
    await Promise.all(busy.map((queryRunner) => queryRunner.release()));
    expect(await running.store.lastEventNumber(input.id)).toBe(1);
  });
});
