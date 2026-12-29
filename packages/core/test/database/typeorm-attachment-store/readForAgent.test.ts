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

describe("TypeormAttachmentStore.readForAgent", () => {
  it("gives a file of a conversation to its agent, and to no other", async () => {
    const attachment = turnAttachment();
    const content = Buffer.from("content");
    await store.create(attachment, content);
    await running.store.create(newConversation({ agent: "demo", attachments: [attachment.id] }));
    expect(await store.readForAgent(attachment.id, "demo")).toEqual({ attachment, content });
    expect(await store.readForAgent(attachment.id, "other")).toBeUndefined();
  });

  it("gives no agent a file that was never sent", async () => {
    const attachment = turnAttachment();
    await store.create(attachment, Buffer.from("content"));
    expect(await store.readForAgent(attachment.id, "demo")).toBeUndefined();
  });
});
