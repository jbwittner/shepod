import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { attachmentsUnderTest, turnAttachment } from "../../helpers.ts";

describe("AttachmentsService.find", () => {
  it("describes a file without reading its content", async () => {
    const { service, store } = attachmentsUnderTest();
    const attachment = turnAttachment();
    await store.create(attachment, Buffer.from("content"));
    store.onRead = (): Promise<void> => Promise.reject(new Error("read"));
    expect(await service.find(attachment.id)).toEqual(attachment);
    expect(await service.find(randomUUID())).toBeUndefined();
  });
});
