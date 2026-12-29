import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { attachmentsUnderTest, FakeFileResponse, turnAttachment } from "../../helpers.ts";

describe("AttachmentsService.sendToAgent", () => {
  it("gives a file to the agent of its conversation only, never as a page", async () => {
    const { service, store } = attachmentsUnderTest();
    const attachment = turnAttachment({ mediaType: "image/png" });
    await store.create(attachment, Buffer.from("content"));
    const early = new FakeFileResponse();
    expect(await service.sendToAgent(attachment.id, "demo", early)).toBe(false);
    store.attach([attachment.id], randomUUID(), "demo");
    const response = new FakeFileResponse();
    expect(await service.sendToAgent(attachment.id, "demo", response)).toBe(true);
    expect(response.sentHeaders).toEqual({
      "content-type": "application/octet-stream",
      "content-length": 7,
      "x-content-type-options": "nosniff",
    });
    expect(response.sentText()).toBe("content");
    const other = new FakeFileResponse();
    expect(await service.sendToAgent(attachment.id, "other", other)).toBe(false);
    expect(other.status).toBeUndefined();
  });
});
