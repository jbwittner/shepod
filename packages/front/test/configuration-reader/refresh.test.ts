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

  it("reads the open agent's profile again when the version changes, and only then", async () => {
    const core = answeringInTurn([
      { status: 200, body: configurationOf() },
      { status: 200, body: profileOf("demo", "old") },
      { status: 200, body: configurationOf() },
      { status: 200, body: laterConfigurationOf() },
      { status: 200, body: profileOf("demo", "new") },
    ]);
    const { reader, page } = configurationReaderOf(core.fetcher);
    await reader.refresh();
    await reader.toggleAgent("demo");
    await reader.refresh();
    expect(page.view.opened).toMatchObject({ profile: { soul: "old" } });

    await reader.refresh();
    expect(page.view.opened).toMatchObject({ profile: { soul: "new" } });
    expect(core.sent).toHaveLength(5);
  });

  it("closes an agent whose configuration is now wrong, or gone", async () => {
    const wrong = { name: "demo", isKnown: true, skillFolders: [], error: "`p` is missing" };
    for (const agents of [[wrong], []]) {
      const core = answeringInTurn([
        { status: 200, body: configurationOf() },
        { status: 200, body: profileOf("demo", "old") },
        { status: 200, body: laterConfigurationOf({ agents }) },
      ]);
      const { reader, page } = configurationReaderOf(core.fetcher);
      await reader.refresh();
      await reader.toggleAgent("demo");
      await reader.refresh();

      expect(page.view.opened).toBeUndefined();
    }
  });

  it("reads the open skill again when the version changes, and closes one that is wrong or gone", async () => {
    const document = { folder: "skills/java", document: "# Java" };
    const wrong = { folder: "skills/java", name: "java", error: "wrong", users: [] };
    const core = answeringInTurn([
      { status: 200, body: configurationOf() },
      { status: 200, body: document },
      { status: 200, body: laterConfigurationOf() },
      { status: 200, body: { ...document, document: "# Java 25" } },
      { status: 200, body: configurationOf({ skills: [wrong] }) },
    ]);
    const { reader, page } = configurationReaderOf(core.fetcher);
    await reader.refresh();
    await reader.toggleSkill("skills/java");
    await reader.refresh();
    expect(page.view.opened).toMatchObject({ document: "# Java 25" });

    await reader.refresh();
    expect(page.view.opened).toBeUndefined();
  });
});
