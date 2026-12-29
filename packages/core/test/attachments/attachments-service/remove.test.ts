import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { attachmentsUnderTest, turnAttachment } from "../../helpers.ts";

describe("AttachmentsService.remove", () => {
  it("removes a file that no message has, and no other", async () => {
    const { service, store } = attachmentsUnderTest();
    const unsent = turnAttachment();
    const sent = turnAttachment({ name: "sent.log" });
    await store.create(unsent, Buffer.from("content"));
    await store.create(sent, Buffer.from("content"));
    store.attach([sent.id], randomUUID(), "demo");
    expect(await service.remove(unsent.id)).toBe(true);
    expect(await service.remove(sent.id)).toBe(false);
    expect(store.storedNames()).toEqual(["sent.log"]);
  });
});
