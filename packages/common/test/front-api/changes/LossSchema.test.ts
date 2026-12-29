import { describe, expect, it } from "vitest";

import { type Loss, LossSchema } from "../../../src/index.ts";

const LOSS: Loss = {
  repositories: [
    { path: "", counts: { uncommittedFiles: 0, unpushedCommits: 0, stashes: 0 } },
    { path: "broken" },
  ],
  omittedRepositories: 0,
  looseFiles: 0,
  isSearchCut: false,
};

describe("LossSchema", () => {
  it("accepts what a deletion would lose, with a repository that could not be read", () => {
    expect(LossSchema.parse(LOSS)).toEqual(LOSS);
  });

  it("requires to say whether the search was cut", () => {
    expect(LossSchema.safeParse({ ...LOSS, isSearchCut: undefined }).success).toBe(false);
  });
});
