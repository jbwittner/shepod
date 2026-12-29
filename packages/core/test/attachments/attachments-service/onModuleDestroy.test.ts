import { PassThrough } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import { attachmentsUnderTest, FakeFileResponse, settle, turnAttachment } from "../../helpers.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("AttachmentsService.onModuleDestroy", () => {
  it("cuts the transfers in progress, and those that come after", async () => {
    vi.useFakeTimers();
    const { service, store } = attachmentsUnderTest();
    const attachment = turnAttachment();
    await store.create(attachment, Buffer.from("content"));
    const uploading = expect(service.upload("slow", new PassThrough())).rejects.toMatchObject({
      name: "UploadCutError",
    });
    const response = new FakeFileResponse({ isSlow: true });
    const sending = service.send(attachment.id, response);
    await settle();
    service.onModuleDestroy();
    await uploading;
    await sending;
    expect(response.destroyed).toBe(true);
    const late = new FakeFileResponse();
    await service.send(attachment.id, late);
    expect(late.destroyed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
