import { randomUUID } from "node:crypto";

import { ATTACHMENTS_SIZE_MAX } from "@jbwittner/shepod-common";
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

  it("sends again a file of the same conversation, and refuses that of another one", async () => {
    const attachments = new TypeormAttachmentStore(running.dataSource);
    const attachment = turnAttachment();
    await attachments.create(attachment, Buffer.from("content"));
    const input = newConversation({ attachments: [attachment.id] });
    await running.store.create(input);
    const ids = [attachment.id];
    const event = await running.store.addTurn(input.id, randomUUID(), "Again", undefined, ids);
    expect(event).toMatchObject({ attachments: [withoutDigest(attachment)] });
    const other = newConversation();
    await running.store.create(other);
    await expect(
      running.store.addTurn(other.id, randomUUID(), "Mine", undefined, ids),
    ).rejects.toMatchObject({ name: "AttachmentsRefusedError", reason: "elsewhere" });
    expect(await running.store.lastEventNumber(other.id)).toBe(1);
  });

  it("refuses files that are too large together", async () => {
    const attachments = new TypeormAttachmentStore(running.dataSource);
    const input = newConversation();
    await running.store.create(input);
    const files = [turnAttachment(), turnAttachment(), turnAttachment()].map((attachment) => ({
      ...attachment,
      size: Math.ceil(ATTACHMENTS_SIZE_MAX / 3) + 1,
    }));
    for (const file of files) {
      await attachments.create(file, Buffer.from("content"));
    }
    const ids = files.map((file) => file.id);
    await expect(
      running.store.addTurn(input.id, randomUUID(), "All", undefined, ids),
    ).rejects.toMatchObject({ name: "AttachmentsRefusedError", reason: "too_large" });
    expect(await running.store.lastEventNumber(input.id)).toBe(1);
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
