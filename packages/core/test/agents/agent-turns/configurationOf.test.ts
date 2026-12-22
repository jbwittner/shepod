import { describe, expect, it } from "vitest";

import { configurationUnderTest, turnsUnderTest } from "../../helpers.ts";

describe("AgentTurns.configurationOf", () => {
  it("gives the default settings without a repository", () => {
    const { turns } = turnsUnderTest();

    expect(turns.configurationOf("demo")).toEqual({ kind: "default" });
  });

  it("gives what the repository holds for this agent now, or why nothing is usable", async () => {
    const { service } = configurationUnderTest("{ demo: { profile: base } }");
    const { turns } = turnsUnderTest({}, service);
    expect(turns.configurationOf("demo")).toEqual({
      kind: "refused",
      message: "The configuration repository has not been read yet.",
    });

    await service.check();

    expect(turns.configurationOf("demo")).toMatchObject({ kind: "ready" });
    expect(turns.configurationOf("other")).toMatchObject({ kind: "refused" });
  });
});
