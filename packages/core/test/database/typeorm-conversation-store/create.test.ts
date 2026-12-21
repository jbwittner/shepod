import { inspect } from "node:util";

import { ConversationEventSchema, ConversationSchema } from "@jbwittner/shepod-common";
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

describe("TypeormConversationStore.create", () => {
  it("stores an idle conversation and its message as event 1", async () => {
    const input = newConversation({ title: "First line", text: "First line\nSecond" });
    const { conversation, event } = await running.store.create(input);
    expect(ConversationSchema.parse(conversation)).toMatchObject({
      id: input.id,
      agent: "demo",
      title: "First line",
      state: "idle",
    });
    expect(ConversationEventSchema.parse(event)).toMatchObject({
      number: 1,
      turnId: input.turnId,
      kind: "user_message",
      text: "First line\nSecond",
    });
    expect(await running.store.find(input.id)).toEqual(conversation);
    expect(await running.store.eventsAfter(input.id, 0, 10)).toEqual([event]);
  });

  it("keeps a NUL character and a lone surrogate as they are written", async () => {
    const text = "before \u0000 and \ud83d after";
    const input = newConversation({ text });
    await running.store.create(input);
    const events = await running.store.eventsAfter(input.id, 0, 10);
    expect(events).toMatchObject([{ kind: "user_message", text }]);
    expect(await running.store.startNextTurn(input.id)).toMatchObject({ text });
  });

  it("stores nothing when a part of it fails", async () => {
    const first = newConversation();
    await running.store.create(first);
    const second = newConversation({ turnId: first.turnId });
    await expect(running.store.create(second)).rejects.toThrow(StoreUnavailableError);
    expect(await running.store.find(second.id)).toBeUndefined();
  });

  it("carries the Postgres code of a failure, and nothing of the message", async () => {
    const first = newConversation();
    await running.store.create(first);
    const secret = "a very private message";
    const failure: unknown = await running.store
      .create(newConversation({ turnId: first.turnId, title: secret, text: secret }))
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "23505" });
    expect(inspect(failure, { depth: null, showHidden: true })).not.toContain(secret);
  });

  it("rejects with StoreUnavailableError before the connection", async () => {
    await expect(unconnectedStore().create(newConversation())).rejects.toThrow(
      StoreUnavailableError,
    );
  });
});
