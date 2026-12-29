import { randomUUID } from "node:crypto";
import { inspect } from "node:util";

import { ConversationEventSchema, ConversationSchema } from "@jbwittner/shepod-common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { StoreUnavailableError } from "../../../src/conversations/conversation-store.ts";
import { TypeormAttachmentStore } from "../../../src/database/typeorm-attachment-store.ts";
import {
  newConversation,
  type RunningStore,
  startStore,
  turnAttachment,
  unconnectedStore,
  withoutDigest,
} from "../../helpers.ts";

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

  it("records the chosen model, for the conversation and its first turn", async () => {
    const input = newConversation({ model: "claude-sonnet-5-6" });
    const { conversation } = await running.store.create(input);
    expect(ConversationSchema.parse(conversation).model).toBe("claude-sonnet-5-6");
    expect(await running.store.find(input.id)).toEqual(conversation);
    const started = await running.store.startNextTurn(input.id);
    expect(started?.model).toBe("claude-sonnet-5-6");
  });

  it("names no model when none is chosen", async () => {
    const input = newConversation();
    const { conversation } = await running.store.create(input);
    expect(conversation).not.toHaveProperty("model");
    expect(await running.store.find(input.id)).not.toHaveProperty("model");
    expect(await running.store.startNextTurn(input.id)).not.toHaveProperty("model");
  });

  it("keeps a NUL character and a lone surrogate as they are written", async () => {
    const text = "before \u0000 and \ud83d after";
    const input = newConversation({ text });
    await running.store.create(input);
    const events = await running.store.eventsAfter(input.id, 0, 10);
    expect(events).toMatchObject([{ kind: "user_message", text }]);
    expect(await running.store.startNextTurn(input.id)).toMatchObject({ text });
  });

  it("gives the files to the conversation, and shows them in the order of the message", async () => {
    const store = new TypeormAttachmentStore(running.dataSource);
    const image = turnAttachment({ mediaType: "image/png", width: 640, height: 400 });
    const other = turnAttachment();
    await store.create(image, Buffer.from("image"));
    await store.create(other, Buffer.from("other"));
    const input = newConversation({ attachments: [other.id, image.id] });
    const { event } = await running.store.create(input);
    expect(ConversationEventSchema.parse(event)).toMatchObject({
      attachments: [withoutDigest(other), withoutDigest(image)],
    });
    expect(await running.store.eventsAfter(input.id, 0, 10)).toEqual([event]);
    expect(await store.deleteUnsent(image.id)).toBe(false);
  });

  it("stores nothing when a file is missing", async () => {
    const store = new TypeormAttachmentStore(running.dataSource);
    const attachment = turnAttachment();
    await store.create(attachment, Buffer.from("content"));
    const input = newConversation({ attachments: [attachment.id, randomUUID()] });
    await expect(running.store.create(input)).rejects.toMatchObject({
      name: "AttachmentsRefusedError",
      reason: "missing",
    });
    expect(await running.store.find(input.id)).toBeUndefined();
    expect(await store.deleteUnsent(attachment.id)).toBe(true);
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
