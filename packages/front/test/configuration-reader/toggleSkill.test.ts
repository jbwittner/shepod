import { describe, expect, it } from "vitest";

import { answering, configurationReaderOf, SlowCore } from "../helpers.ts";

const FOLDER = "skills/java";
const JAVA_PATH = "/api/configuration/skill?folder=skills%2Fjava";

describe("ConfigurationReader.toggleSkill", () => {
  it("opens the skill, shows its document, then closes it", async () => {
    const core = new SlowCore();
    const { reader, page } = configurationReaderOf(core.fetcher);
    void reader.toggleSkill(FOLDER);
    expect(page.view.opened).toEqual({ kind: "skill", key: FOLDER, isUnread: false });

    await core.answer(JAVA_PATH, { folder: FOLDER, document: "# Java" });
    expect(page.view.opened).toEqual({
      kind: "skill",
      key: FOLDER,
      document: "# Java",
      isUnread: false,
    });

    void reader.toggleSkill(FOLDER);
    expect(page.view.opened).toBeUndefined();
  });

  it("shows an empty document", async () => {
    const { reader, page } = configurationReaderOf(
      answering(200, { folder: FOLDER, document: "" }).fetcher,
    );
    await reader.toggleSkill(FOLDER);

    expect(page.view.opened).toMatchObject({ document: "", isUnread: false });
  });

  it("says that a document could not be read", async () => {
    const { reader, page } = configurationReaderOf(answering(503).fetcher);
    await reader.toggleSkill(FOLDER);

    expect(page.view.opened).toEqual({ kind: "skill", key: FOLDER, isUnread: true });
  });
});
