import { randomBytes } from "node:crypto";

import { ATTACHMENT_SIZE_MAX } from "@jbwittner/shepod-common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TypeormAttachmentStore } from "../../../src/database/typeorm-attachment-store.ts";
import {
  type RunningStore,
  startStore,
  turnAttachment,
  unconnectedDataSource,
} from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;
let store: TypeormAttachmentStore;

beforeAll(async () => {
  running = await startStore();
  store = new TypeormAttachmentStore(running.dataSource);
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(() => running.stop());

describe("TypeormAttachmentStore.create", () => {
  it("keeps the largest file as it is, whatever its bytes", async () => {
    const content = randomBytes(ATTACHMENT_SIZE_MAX);
    const attachment = turnAttachment({ size: content.length });
    await store.create(attachment, content);
    const stored = await store.read(attachment.id);
    expect(stored?.attachment).toEqual(attachment);
    expect(stored?.content.equals(content)).toBe(true);
  });

  it("rejects with a code only while the database is not connected", async () => {
    const gone = new TypeormAttachmentStore(unconnectedDataSource());
    await expect(gone.create(turnAttachment(), Buffer.from("a"))).rejects.toMatchObject({
      name: "StoreUnavailableError",
      code: "not_connected",
    });
  });
});
