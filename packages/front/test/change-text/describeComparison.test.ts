import type { ChangedRepository } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { describeComparison } from "../../src/lib/change-text.ts";

const REPOSITORY: ChangedRepository = { path: "", files: [], omittedFiles: 0 };

describe("describeComparison", () => {
  it.each([
    [
      { branch: "fix", base: "origin/main", comparedWith: "origin" },
      "fix, compared with origin/main",
    ],
    [{ branch: "main", comparedWith: "last_commit" }, "main, compared with its last commit"],
    [{ comparedWith: "last_commit" }, "no branch, compared with its last commit"],
    [
      { branch: "fix", base: "origin/main", comparedWith: "no_common_commit" },
      "fix, compared with its last commit: no common commit was found with origin/main",
    ],
    [{ branch: "main", comparedWith: "nothing" }, "main, without any commit yet"],
    [{}, "This repository could not be read."],
  ] as const)("describes %o", (fields, text) => {
    expect(describeComparison({ ...REPOSITORY, ...fields })).toBe(text);
  });
});
