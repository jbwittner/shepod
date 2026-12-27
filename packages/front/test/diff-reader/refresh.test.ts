import { describe, expect, it } from "vitest";

import {
  answering,
  DIFF_PATH,
  diffReaderOf,
  FILE_DIFF,
  OFFLINE_REFUSAL,
  SlowCore,
} from "../helpers.ts";

describe("DiffReader.refresh", () => {
  it("reads nothing while the file is closed", async () => {
    const core = answering(200, FILE_DIFF);
    await diffReaderOf(core.fetcher).reader.refresh();
    expect(core.sent).toEqual([]);
  });

  it("shows the newest answer, whatever their order", async () => {
    const core = new SlowCore();
    const { reader, page } = diffReaderOf(core.fetcher);
    void reader.toggle();
    void reader.refresh();
    const newest = { text: "newest", isCut: false };
    await core.answer(DIFF_PATH, newest, "newest");
    await core.answer(DIFF_PATH, FILE_DIFF);
    expect(page.view.diff).toEqual(newest);
  });

  it("replaces the diff by the reason when it cannot be read any more", async () => {
    const core = new SlowCore();
    const { reader, page } = diffReaderOf(core.fetcher);
    void reader.toggle();
    await core.answer(DIFF_PATH, FILE_DIFF);
    void reader.refresh();
    await core.answer(DIFF_PATH, OFFLINE_REFUSAL, "oldest", 409);
    expect(page.view).toEqual({
      isOpen: true,
      diff: undefined,
      problem: OFFLINE_REFUSAL.message,
    });
  });
});
