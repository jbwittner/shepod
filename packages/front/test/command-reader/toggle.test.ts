import { describe, expect, it } from "vitest";

import { answering, COMMAND_DETAILS, COMMAND_PATH, commandReaderOf, SlowCore } from "../helpers.ts";

describe("CommandReader.toggle", () => {
  it("reads the command only when it opens, then closes it", async () => {
    const core = answering(200, COMMAND_DETAILS);
    const { reader, page } = commandReaderOf(core.fetcher);
    expect(core.sent).toEqual([]);

    await reader.toggle();
    expect(core.sent).toEqual([{ path: COMMAND_PATH, method: "GET", body: undefined }]);
    expect(page.view).toEqual({
      isOpen: true,
      isOutdated: false,
      isUnread: false,
      details: COMMAND_DETAILS,
    });

    await reader.toggle();
    expect(page.view.isOpen).toBe(false);
    expect(core.sent).toHaveLength(1);
  });

  it("is open without any detail while the core has not answered", () => {
    const { reader, page } = commandReaderOf(new SlowCore().fetcher);
    void reader.toggle();
    expect(page.view).toEqual({
      isOpen: true,
      isOutdated: true,
      isUnread: false,
      details: undefined,
    });
  });

  it("says that the command could not be read, and tries again when it opens again", async () => {
    const core = new SlowCore();
    const { reader, page } = commandReaderOf(core.fetcher);
    void reader.toggle();
    await core.answer(COMMAND_PATH, {}, "oldest", 503);
    expect(page.view).toEqual({
      isOpen: true,
      isOutdated: true,
      isUnread: true,
      details: undefined,
    });

    void reader.toggle();
    void reader.toggle();
    expect(page.view).toEqual({
      isOpen: true,
      isOutdated: true,
      isUnread: false,
      details: undefined,
    });
    await core.answer(COMMAND_PATH, COMMAND_DETAILS);
    expect(page.view.details).toEqual(COMMAND_DETAILS);
  });

  it("ignores an answer that comes once it is closed", async () => {
    const core = new SlowCore();
    const { reader, page } = commandReaderOf(core.fetcher);
    void reader.toggle();
    void reader.toggle();
    await core.answer(COMMAND_PATH, COMMAND_DETAILS);
    expect(page.view).toEqual({
      isOpen: false,
      isOutdated: false,
      isUnread: false,
      details: undefined,
    });
  });
});
