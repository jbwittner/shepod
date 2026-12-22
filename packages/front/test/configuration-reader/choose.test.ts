import { describe, expect, it } from "vitest";

import { answering, configurationReaderOf, profileOf, SlowCore } from "../helpers.ts";

describe("ConfigurationReader.choose", () => {
  it("shows the agent as chosen, then its profile", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    void reader.choose("demo");
    expect(page.view).toMatchObject({ chosenName: "demo", profile: undefined });

    await core.answer("/api/configuration/agents/demo", profileOf("demo", "kind"));
    expect(page.view.profile).toEqual(profileOf("demo", "kind"));
  });

  it("shows the last profile asked for, whatever the order of the answers", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    void reader.choose("demo");
    void reader.choose("demo");

    await core.answer("/api/configuration/agents/demo", profileOf("demo", "new"), "newest");
    await core.answer("/api/configuration/agents/demo", profileOf("demo", "old"));

    expect(page.view.profile?.soul).toBe("new");
  });

  it("no longer shows the previous agent while the next one is read", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    void reader.choose("demo");
    await core.answer("/api/configuration/agents/demo", profileOf("demo", "kind"));

    void reader.choose("other");
    expect(page.view).toMatchObject({ chosenName: "other", profile: undefined });
  });

  it("says that a profile could not be read, until it is chosen again", async () => {
    const { reader, page } = configurationReaderOf(answering(503).fetcher);
    await reader.choose("demo");
    expect(page.view.isProfileUnread).toBe(true);

    void reader.choose("demo");
    expect(page.view.isProfileUnread).toBe(false);
  });
});
