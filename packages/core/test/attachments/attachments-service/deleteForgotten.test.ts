import { afterEach, describe, expect, it, vi } from "vitest";

import { attachmentsUnderTest, settle, turnAttachment } from "../../helpers.ts";

const HOUR_MS = 3_600_000;

const DAY_MS = 24 * HOUR_MS;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AttachmentsService.deleteForgotten", () => {
  it("deletes what was never sent for 7 days, when the store opens, then every hour", async () => {
    vi.useFakeTimers();
    const { service, store, conversations } = attachmentsUnderTest({ isOpen: false });
    await store.create(turnAttachment({ name: "old" }), Buffer.from("content"));
    vi.setSystemTime(Date.now() + 7 * DAY_MS + 1);
    await store.create(turnAttachment({ name: "recent" }), Buffer.from("content"));
    await settle();
    expect(store.storedNames()).toEqual(["old", "recent"]);
    conversations.open();
    await settle();
    expect(store.storedNames()).toEqual(["recent"]);
    await vi.advanceTimersByTimeAsync(7 * DAY_MS);
    expect(store.storedNames()).toEqual(["recent"]);
    await vi.advanceTimersByTimeAsync(HOUR_MS);
    expect(store.storedNames()).toEqual([]);
    service.onModuleDestroy();
  });

  it("goes on after a failure of the store, which it logs by its code", async () => {
    vi.useFakeTimers();
    const write = vi.spyOn(console, "log").mockImplementation(() => {});
    const { service, store } = attachmentsUnderTest();
    await store.create(turnAttachment(), Buffer.from("content"));
    vi.setSystemTime(Date.now() + 8 * DAY_MS);
    store.isFailing = true;
    await service.deleteForgotten();
    expect(write.mock.calls.map(([line]) => String(line)).join("")).toContain("ECONNREFUSED");
    store.isFailing = false;
    await vi.advanceTimersByTimeAsync(HOUR_MS);
    expect(store.storedNames()).toEqual([]);
    service.onModuleDestroy();
  });
});
