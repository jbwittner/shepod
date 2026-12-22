import { describe, expect, it } from "vitest";

import {
  answeringInTurn,
  configurationOf,
  configurationReaderOf,
  laterConfigurationOf,
  profileOf,
  SlowCore,
} from "../helpers.ts";

describe("ConfigurationReader.refresh", () => {
  it("shows what the core read, then keeps it and says so when the core does not answer", async () => {
    const core = answeringInTurn([{ status: 200, body: configurationOf() }, { status: 503 }]);
    const { reader, page } = configurationReaderOf(core.fetcher);

    await reader.refresh();
    expect(page.view).toMatchObject({ configuration: configurationOf(), isUnread: false });

    await reader.refresh();
    expect(page.view).toMatchObject({ configuration: configurationOf(), isUnread: true });
  });

  it("drops an answer older than the one shown", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    void reader.refresh();
    void reader.refresh();

    await core.answer("/api/configuration", laterConfigurationOf(), "newest");
    await core.answer("/api/configuration", configurationOf());

    expect(page.view.configuration).toEqual(laterConfigurationOf());
  });

  it("drops an answer asked for before the end of a check", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    void reader.refresh();
    void reader.check();

    const configuration = laterConfigurationOf();
    await core.answer("/api/configuration/check", { outcome: "new_version", configuration });
    await core.answer("/api/configuration", configurationOf());

    expect(page.view.configuration).toEqual(configuration);
  });

  it("reads the chosen agent's profile again when the version changes, and only then", async () => {
    const core = answeringInTurn([
      { status: 200, body: configurationOf() },
      { status: 200, body: profileOf("demo", "old") },
      { status: 200, body: configurationOf() },
      { status: 200, body: laterConfigurationOf() },
      { status: 200, body: profileOf("demo", "new") },
    ]);
    const { reader, page } = configurationReaderOf(core.fetcher);
    await reader.refresh();
    await reader.choose("demo");
    await reader.refresh();
    expect(page.view.profile?.soul).toBe("old");

    await reader.refresh();
    expect(page.view.profile?.soul).toBe("new");
    expect(core.sent).toHaveLength(5);
  });

  it("no longer shows an agent whose configuration is now wrong, or gone", async () => {
    const wrong = { name: "demo", isKnown: true, skillFolders: [], error: "`p` is missing" };
    for (const agents of [[wrong], []]) {
      const core = answeringInTurn([
        { status: 200, body: configurationOf() },
        { status: 200, body: profileOf("demo", "old") },
        { status: 200, body: laterConfigurationOf({ agents }) },
      ]);
      const { reader, page } = configurationReaderOf(core.fetcher);
      await reader.refresh();
      await reader.choose("demo");
      await reader.refresh();

      expect(page.view.chosenName).toBeUndefined();
      expect(page.view.profile).toBeUndefined();
    }
  });
});
