import { describe, expect, it } from "vitest";

import { readSkillDocument } from "../../src/lib/configuration.ts";
import { answering, unreachable } from "../helpers.ts";

describe("readSkillDocument", () => {
  it("asks for the skill of this folder", async () => {
    const core = answering(200, { folder: "skills/java", document: "# Java" });

    expect(await readSkillDocument("skills/java", core.fetcher)).toBe("# Java");
    expect(core.sent[0]?.path).toBe("/api/configuration/skill?folder=skills%2Fjava");
  });

  it("gives nothing when the core has none, breaks the contract or cannot be reached", async () => {
    expect(await readSkillDocument("s", answering(404).fetcher)).toBeUndefined();
    expect(await readSkillDocument("s", answering(200, { wrong: true }).fetcher)).toBeUndefined();
    expect(await readSkillDocument("s", unreachable())).toBeUndefined();
  });
});
