import { describe, expect, it } from "vitest";

import { describeLoss } from "../../src/lib/loss-text.ts";
import { NO_LOSS } from "../helpers.ts";

const CLEAN = { uncommittedFiles: 0, unpushedCommits: 0, stashes: 0 };

describe("describeLoss", () => {
  it("says what each repository would lose, and leaves out the clean ones", () => {
    const repositories = [
      { path: "shop-api", counts: { uncommittedFiles: 1200, unpushedCommits: 2, stashes: 1 } },
      { path: "shop-front", counts: { ...CLEAN, uncommittedFiles: 1 } },
      { path: "", counts: { ...CLEAN, unpushedCommits: 1, stashes: 2 } },
      { path: "clean", counts: CLEAN },
    ];
    expect(describeLoss({ ...NO_LOSS, repositories })).toEqual({
      repositories: [
        { name: "shop-api", text: "1,200 files not committed, 2 commits not pushed, 1 stash" },
        { name: "shop-front", text: "1 file not committed" },
        { name: "The conversation's folder", text: "1 commit not pushed, 2 stashes" },
      ],
      notes: [],
      nothingFound: undefined,
    });
  });

  it("never takes a repository that could not be read for a clean one", () => {
    const repositories = [{ path: "broken" }, { path: "clean", counts: CLEAN }];
    expect(describeLoss({ ...NO_LOSS, repositories })).toMatchObject({
      repositories: [{ name: "broken", text: "could not be read" }],
      nothingFound: undefined,
    });
  });

  it("tells the files outside of any repository, and what was not looked at", () => {
    const loss = { ...NO_LOSS, omittedRepositories: 2, looseFiles: 12, isSearchCut: true };
    expect(describeLoss(loss)).toEqual({
      repositories: [],
      notes: [
        "12 files outside of any repository.",
        "2 more repositories were not checked.",
        "A part of the folder could not be searched: it may hold more.",
      ],
      nothingFound: undefined,
    });
    const single = describeLoss({ ...NO_LOSS, omittedRepositories: 1, looseFiles: 1 });
    expect(single.notes).toEqual([
      "1 file outside of any repository.",
      "1 more repository was not checked.",
    ]);
  });

  it("says that nothing was found, never that nothing will be lost", () => {
    const found = [0, 1, 2].map((count) => {
      const repositories = Array.from({ length: count }, (_, index) => ({
        path: `r${index}`,
        counts: CLEAN,
      }));
      return describeLoss({ ...NO_LOSS, repositories }).nothingFound;
    });
    expect(found).toEqual([
      "No unsaved work found in its folder.",
      "No unsaved work found in 1 repository.",
      "No unsaved work found in 2 repositories.",
    ]);
  });
});
