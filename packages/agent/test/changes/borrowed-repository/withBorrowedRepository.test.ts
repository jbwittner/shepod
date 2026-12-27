import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { withBorrowedRepository } from "../../../src/changes/borrowed-repository.ts";
import { createRepository, gitIn, temporaryHome } from "../../helpers.ts";

const signal = new AbortController().signal;

describe("withBorrowedRepository", () => {
  it("lends a Git folder of its own, removed afterwards, even after an error", async () => {
    const folder = temporaryHome();
    createRepository(folder, { "a.ts": "a\n" });
    let lent = "";
    const work = withBorrowedRepository(folder, signal, async (borrowed) => {
      lent = borrowed.gitDirectory;
      expect(existsSync(lent)).toBe(true);
      const { output } = await borrowed.git(["rev-parse", "--absolute-git-dir"]);
      expect(output.toString()).not.toContain(join(folder, ".git"));
      throw new Error("the work failed");
    });
    await expect(work).rejects.toThrow("the work failed");
    expect(lent).not.toBe("");
    expect(existsSync(lent)).toBe(false);
  });

  it("compares with the point where the branch left origin", async () => {
    const folder = temporaryHome();
    createRepository(folder, {});
    const start = gitIn(folder, "rev-parse", "HEAD").trim();
    gitIn(folder, "update-ref", "refs/remotes/origin/trunk", start);
    gitIn(folder, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    gitIn(folder, "checkout", "--quiet", "-b", "fix/cart");
    gitIn(folder, "commit", "--quiet", "--allow-empty", "--message=Second");
    await withBorrowedRepository(folder, signal, ({ comparison }) => {
      expect(comparison).toEqual({
        reference: start,
        head: gitIn(folder, "rev-parse", "HEAD").trim(),
        branch: "fix/cart",
        base: "origin/trunk",
        comparedWith: "origin",
      });
      return Promise.resolve();
    });
  });

  it("compares with the last commit when no commit is shared with origin, and says so", async () => {
    const folder = temporaryHome();
    createRepository(folder, {});
    const tree = gitIn(folder, "rev-parse", "HEAD^{tree}").trim();
    const other = gitIn(folder, "commit-tree", "-m", "Other", tree).trim();
    gitIn(folder, "commit", "--quiet", "--allow-empty", "--amend", "--message=Mine");
    gitIn(folder, "update-ref", "refs/remotes/origin/main", other);
    await withBorrowedRepository(folder, signal, ({ comparison }) => {
      expect(comparison).toMatchObject({ base: "origin/main", comparedWith: "no_common_commit" });
      expect(comparison.reference).toBe(comparison.head);
      return Promise.resolve();
    });
  });

  it("refuses a folder whose .git is not a repository, without looking at its parents", async () => {
    const folder = temporaryHome();
    createRepository(folder, { "broken/.keep": "" });
    const broken = join(folder, "broken");
    gitIn(broken, "init", "--quiet");
    rmSync(join(broken, ".git/HEAD"));
    const work = withBorrowedRepository(broken, signal, () => Promise.resolve());
    await expect(work).rejects.toMatchObject({ reason: "unreadable" });
  });
});
