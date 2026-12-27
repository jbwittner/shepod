import { describe, expect, it } from "vitest";

import { ChangesSchema } from "../../../src/index.ts";

describe("ChangesSchema", () => {
  it("accepts a folder without a repository, and refuses an unknown field", () => {
    const changes = {
      repositories: [],
      omittedRepositories: 0,
      looseFiles: ["notes.md"],
      omittedLooseFiles: 0,
      isSearchCut: false,
    };
    expect(ChangesSchema.parse(changes)).toEqual(changes);
    expect(ChangesSchema.safeParse({ ...changes, kind: "list" }).success).toBe(false);
  });
});
