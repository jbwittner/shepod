import { describe, expect, it } from "vitest";

import { answering, COMMAND_DETAILS, COMMAND_PATH, commandReaderOf, SlowCore } from "../helpers.ts";

const { command } = COMMAND_DETAILS;

describe("CommandReader.refresh", () => {
  it("reads nothing while the command is closed", async () => {
    const core = answering(200, COMMAND_DETAILS);
    await commandReaderOf(core.fetcher).reader.refresh();
    expect(core.sent).toEqual([]);
  });

  it("keeps the command on screen, marked as outdated, until its output is read", async () => {
    const core = new SlowCore();
    const { reader, page } = commandReaderOf(core.fetcher);
    void reader.toggle();
    await core.answer(COMMAND_PATH, { command });
    void reader.refresh();
    expect(page.view).toMatchObject({ isOutdated: true, isUnread: false, details: { command } });
    await core.answer(COMMAND_PATH, COMMAND_DETAILS);
    expect(page.view).toMatchObject({ isOutdated: false, details: COMMAND_DETAILS });
  });

  it("ignores an older answer that comes last", async () => {
    const core = new SlowCore();
    const { reader, page } = commandReaderOf(core.fetcher);
    void reader.toggle();
    void reader.refresh();
    await core.answer(COMMAND_PATH, COMMAND_DETAILS, "newest");
    await core.answer(COMMAND_PATH, { command });
    expect(page.view.details).toEqual(COMMAND_DETAILS);
  });

  it("says that the output could not be read, and keeps the command marked as outdated", async () => {
    const core = new SlowCore();
    const { reader, page } = commandReaderOf(core.fetcher);
    void reader.toggle();
    await core.answer(COMMAND_PATH, { command });
    void reader.refresh();
    await core.answer(COMMAND_PATH, {}, "oldest", 503);
    expect(page.view).toEqual({
      isOpen: true,
      isOutdated: true,
      isUnread: true,
      details: { command },
    });
  });
});
