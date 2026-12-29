import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { TypeormAttachmentStore } from "../../../src/database/typeorm-attachment-store.ts";
import { type RunningStore, startStore, turnAttachment } from "../../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

let running: RunningStore;
let store: TypeormAttachmentStore;

beforeAll(async () => {
  running = await startStore();
  store = new TypeormAttachmentStore(running.dataSource);
}, POSTGRES_TEST_TIMEOUT_MS);

afterAll(() => running.stop());

describe("TypeormAttachmentStore.find", () => {
  it("describes a file, with the dimensions of an image only", async () => {
    const image = turnAttachment({ mediaType: "image/png", width: 640, height: 400 });
    const other = turnAttachment({ name: "été 📷.log" });
    await store.create(image, Buffer.from("image"));
    await store.create(other, Buffer.from("other"));
    expect(await store.find(image.id)).toEqual(image);
    expect(await store.find(other.id)).toEqual(other);
  });

  it("gives nothing for an unknown file", async () => {
    expect(await store.find(turnAttachment().id)).toBeUndefined();
  });
});
