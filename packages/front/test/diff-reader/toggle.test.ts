import { describe, expect, it } from "vitest";

import { DIFF_PATH, diffReaderOf, FILE_DIFF, SlowCore } from "../helpers.ts";

describe("DiffReader.toggle", () => {
  it("reads the diff when it opens, and forgets it when it closes", async () => {
    const core = new SlowCore();
    const { reader, page } = diffReaderOf(core.fetcher);
    void reader.toggle();
    expect(page.view).toMatchObject({ isOpen: true, diff: undefined });
    await core.answer(DIFF_PATH, FILE_DIFF);
    expect(page.view).toEqual({ isOpen: true, diff: FILE_DIFF, problem: undefined });
    void reader.toggle();
    expect(page.view).toEqual({ isOpen: false, diff: undefined, problem: undefined });
  });

  it("ignores an answer that comes once it is closed", async () => {
    const core = new SlowCore();
    const { reader, page } = diffReaderOf(core.fetcher);
    void reader.toggle();
    void reader.toggle();
    await core.answer(DIFF_PATH, FILE_DIFF);
    expect(page.view).toEqual({ isOpen: false, diff: undefined, problem: undefined });
  });
});
