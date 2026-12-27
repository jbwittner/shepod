import { describe, expect, it } from "vitest";

import { CHANGES, CHANGES_PATH, changesReaderOf, OFFLINE_REFUSAL, SlowCore } from "../helpers.ts";

describe("ChangesReader.refresh", () => {
  it("keeps the list on screen during the next read, then says when it was read", async () => {
    const core = new SlowCore();
    const { reader, page } = changesReaderOf(core.fetcher);
    void reader.refresh();
    expect(page.view).toMatchObject({ isReading: true, changes: undefined });
    await core.answer(CHANGES_PATH, CHANGES);
    expect(page.view).toMatchObject({ isReading: false, changes: CHANGES, problem: undefined });
    expect(page.view.readAt).toBeInstanceOf(Date);
    void reader.refresh();
    expect(page.view).toMatchObject({ isReading: true, changes: CHANGES });
  });

  it("removes the former list when the agent is offline: it could be wrong by now", async () => {
    const core = new SlowCore();
    const { reader, page } = changesReaderOf(core.fetcher);
    void reader.refresh();
    await core.answer(CHANGES_PATH, CHANGES);
    void reader.refresh();
    await core.answer(CHANGES_PATH, OFFLINE_REFUSAL, "oldest", 409);
    expect(page.view).toEqual({
      isReading: false,
      changes: undefined,
      problem: OFFLINE_REFUSAL.message,
      readAt: undefined,
    });
  });

  it("asks nothing more while a read is in progress", async () => {
    const core = new SlowCore();
    const { reader, page } = changesReaderOf(core.fetcher);
    void reader.refresh();
    void reader.refresh();
    await core.answer(CHANGES_PATH, CHANGES);
    expect(page.view.isReading).toBe(false);
    await expect(core.answer(CHANGES_PATH, CHANGES)).rejects.toThrow("nothing waits");
  });
});
