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

/** Adds a file created at this date. */
async function createAt(date: string): Promise<string> {
  const attachment = turnAttachment();
  await store.create(attachment, Buffer.from("content"));
  await running.dataSource.query("UPDATE attachments SET created_at = $1 WHERE id = $2", [
    date,
    attachment.id,
  ]);
  return attachment.id;
}

describe("TypeormAttachmentStore.deleteUnsentBefore", () => {
  it("deletes the files never sent that are older, and says how many", async () => {
    const old = await createAt("2026-12-01T00:00:00Z");
    const sent = await createAt("2026-12-01T00:00:00Z");
    const recent = await createAt("2026-12-20T00:00:00Z");
    await running.store.create(newConversation({ attachments: [sent] }));
    expect(await store.deleteUnsentBefore(new Date("2026-12-10T00:00:00Z"))).toBe(1);
    expect(await store.find(old)).toBeUndefined();
    expect(await store.find(sent)).toBeDefined();
    expect(await store.find(recent)).toBeDefined();
  });
});
