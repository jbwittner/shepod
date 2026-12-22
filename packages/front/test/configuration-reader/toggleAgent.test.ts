import { describe, expect, it } from "vitest";

import { answering, configurationReaderOf, profileOf, SlowCore } from "../helpers.ts";

const DEMO_PATH = "/api/configuration/agents/demo";

describe("ConfigurationReader.toggleAgent", () => {
  it("opens the agent, then shows its profile", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    void reader.toggleAgent("demo");
    expect(page.view.opened).toEqual({ kind: "agent", key: "demo", isUnread: false });

    await core.answer(DEMO_PATH, profileOf("demo", "kind"));
    expect(page.view.opened).toEqual({
      kind: "agent",
      key: "demo",
      profile: profileOf("demo", "kind"),
      isUnread: false,
    });
  });

  it("closes the agent that is open, and ignores its late answer", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    void reader.toggleAgent("demo");
    void reader.toggleAgent("demo");
    expect(page.view.opened).toBeUndefined();

    await core.answer(DEMO_PATH, profileOf("demo", "late"));
    expect(page.view.opened).toBeUndefined();
  });

  it("shows the last answer asked for when an agent is opened again", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    void reader.toggleAgent("demo");
    void reader.toggleAgent("demo");
    void reader.toggleAgent("demo");

    await core.answer(DEMO_PATH, profileOf("demo", "new"), "newest");
    await core.answer(DEMO_PATH, profileOf("demo", "old"));
    expect(page.view.opened).toMatchObject({ profile: { soul: "new" } });
  });

  it("closes the previous row, a skill included", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    void reader.toggleSkill("demo");

    void reader.toggleAgent("demo");
    expect(page.view.opened).toEqual({ kind: "agent", key: "demo", isUnread: false });

    void reader.toggleAgent("other");
    await core.answer(DEMO_PATH, profileOf("demo", "late"));
    expect(page.view.opened).toEqual({ kind: "agent", key: "other", isUnread: false });
  });

  it("says that a profile could not be read", async () => {
    const { reader, page } = configurationReaderOf(answering(503).fetcher);
    await reader.toggleAgent("demo");

    expect(page.view.opened).toEqual({ kind: "agent", key: "demo", isUnread: true });
  });
});
