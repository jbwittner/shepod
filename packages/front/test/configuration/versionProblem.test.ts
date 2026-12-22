import { describe, expect, it } from "vitest";

import { versionProblem } from "../../src/lib/configuration.ts";
import { COMMIT, configurationOf } from "../helpers.ts";

describe("versionProblem", () => {
  it("gives nothing for a version that can be used, or without a repository", () => {
    expect(versionProblem(configurationOf())).toBeUndefined();
    expect(versionProblem({ agents: [], skills: [] })).toBeUndefined();
  });

  it("gives the error of the whole version", () => {
    const version = {
      commit: COMMIT,
      readAt: "2026-12-22T10:00:00.000Z",
      error: "`shepod.yaml` is missing",
    };

    expect(versionProblem(configurationOf({ version }))).toBe("`shepod.yaml` is missing");
  });

  it("says that nothing was read yet", () => {
    const { repository } = configurationOf();

    expect(versionProblem({ repository, agents: [], skills: [] })).toBe(
      "The configuration repository has not been read yet.",
    );
  });
});
