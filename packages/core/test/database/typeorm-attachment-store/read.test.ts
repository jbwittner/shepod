import { randomBytes } from "node:crypto";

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

describe("TypeormAttachmentStore.read", () => {
  it("gives a file with its content, sent or not", async () => {
    const attachment = turnAttachment();
    const content = Buffer.from("content");
    await store.create(attachment, content);
    expect(await store.read(attachment.id)).toEqual({ attachment, content });
    await running.store.create(newConversation({ attachments: [attachment.id] }));
    expect(await store.read(attachment.id)).toEqual({ attachment, content });
  });

  it("gives whole a file that takes several queries", async () => {
    const content = randomBytes(2.5 * 1024 * 1024);
    const attachment = turnAttachment({ size: content.length });
    await store.create(attachment, content);
    const file = await store.read(attachment.id);
    expect(file?.content.equals(content)).toBe(true);
  });

  it("gives nothing for an unknown file", async () => {
    expect(await store.read(turnAttachment().id)).toBeUndefined();
  });
});
