import { randomUUID } from "node:crypto";
import { once } from "node:events";

import { afterEach, describe, expect, it, vi } from "vitest";

import { attachmentsUnderTest, FakeFileResponse, settle, turnAttachment } from "../../helpers.ts";

/** How long the core gives a peer to take a file. */
const DOWNLOAD_TIMEOUT_MS = 60_000;

afterEach(() => {
  vi.useRealTimers();
});

describe("AttachmentsService.send", () => {
  it("answers with the headers of a page and the content", async () => {
    const { service, store } = attachmentsUnderTest();
    const attachment = turnAttachment();
    await store.create(attachment, Buffer.from("content"));
    const response = new FakeFileResponse();
    expect(await service.send(attachment.id, response)).toBe(true);
    expect(response.status).toBe(200);
    expect(response.sentHeaders).toMatchObject({
      "content-type": "application/octet-stream",
      "content-length": 7,
      "x-content-type-options": "nosniff",
    });
    expect(response.sentText()).toBe("content");
  });

  it("answers nothing for an unknown file", async () => {
    const response = new FakeFileResponse();
    expect(await attachmentsUnderTest().service.send(randomUUID(), response)).toBe(false);
    expect(response.status).toBeUndefined();
  });

  it("sends four files at once, and reads no more meanwhile", async () => {
    vi.useFakeTimers();
    const { service, store } = attachmentsUnderTest();
    const attachment = turnAttachment();
    await store.create(attachment, Buffer.from("content"));
    // The page takes four of them slowly, and an agent waits with it.
    const slow = Array.from({ length: 4 }, () => new FakeFileResponse({ isSlow: true }));
    const sending = slow.map((response) => service.send(attachment.id, response));
    const last = new FakeFileResponse();
    const waiting = service.sendToAgent(randomUUID(), "demo", last);
    let isLastRead = false;
    store.onRead = (): Promise<void> => {
      isLastRead = true;
      return Promise.resolve();
    };
    await settle();
    expect(isLastRead).toBe(false);
    slow[0]?.takeAll();
    await sending[0];
    expect(await waiting).toBe(false);
    expect(isLastRead).toBe(true);
    for (const response of slow) {
      response.takeAll();
    }
    await Promise.all(sending);
  });

  it("cuts a peer that takes too long, which leaves its place", async () => {
    vi.useFakeTimers();
    const { service, store } = attachmentsUnderTest();
    const attachment = turnAttachment();
    await store.create(attachment, Buffer.from("content"));
    const response = new FakeFileResponse({ isSlow: true });
    const sending = service.send(attachment.id, response);
    await vi.advanceTimersByTimeAsync(DOWNLOAD_TIMEOUT_MS);
    await sending;
    expect(response.destroyed).toBe(true);
  });

  it("leaves its place at once when the peer leaves during the read", async () => {
    const { service, store } = attachmentsUnderTest();
    const attachment = turnAttachment();
    await store.create(attachment, Buffer.from("content"));
    const response = new FakeFileResponse();
    store.onRead = async (): Promise<void> => {
      response.destroy();
      await once(response, "close");
    };
    expect(await service.send(attachment.id, response)).toBe(true);
  }, 1000);

  it("reads no file for a peer that left", async () => {
    const { service, store } = attachmentsUnderTest();
    let isRead = false;
    store.onRead = (): Promise<void> => {
      isRead = true;
      return Promise.resolve();
    };
    const response = new FakeFileResponse();
    response.destroy();
    await service.send(randomUUID(), response);
    expect(isRead).toBe(false);
  });
});
