import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TypeormAttachmentStore } from "../../../src/database/typeorm-attachment-store.ts";
import { newConversation, type RunningStore, startStore, turnAttachment } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;
let store: TypeormAttachmentStore;

beforeAll(async () => {
  running = await startStore();
  store = new TypeormAttachmentStore(running.dataSource);
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(() => running.stop());

describe("TypeormAttachmentStore.deleteUnsent", () => {
  it("deletes a file that was never sent, once", async () => {
    const attachment = turnAttachment();
    await store.create(attachment, Buffer.from("content"));
    expect(await store.deleteUnsent(attachment.id)).toBe(true);
    expect(await store.find(attachment.id)).toBeUndefined();
    expect(await store.deleteUnsent(attachment.id)).toBe(false);
  });

  it("keeps a file that a message has", async () => {
    const attachment = turnAttachment();
    await store.create(attachment, Buffer.from("content"));
    await running.store.create(newConversation({ attachments: [attachment.id] }));
    expect(await store.deleteUnsent(attachment.id)).toBe(false);
    expect(await store.find(attachment.id)).toEqual(attachment);
  });
});
