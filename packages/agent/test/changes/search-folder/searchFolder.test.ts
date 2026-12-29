import { chmodSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { searchFolder } from "../../../src/changes/search-folder.ts";
import { temporaryHome, writeFiles } from "../../helpers.ts";

describe("searchFolder", () => {
  it("finds the repositories, nested ones and linked worktrees included, and the files outside", async () => {
    const folder = temporaryHome();
    mkdirSync(join(folder, "shop/.git"), { recursive: true });
    mkdirSync(join(folder, "shop/vendor/lib/.git"), { recursive: true });
    writeFiles(folder, {
      "shop/a.ts": "",
      "worktree/.git": "gitdir: ../shop/.git/worktrees/worktree",
      "notes.md": "",
      "data/export.csv": "",
    });
    expect(await searchFolder(folder)).toEqual({
      repositories: ["shop", "worktree", "shop/vendor/lib"],
      looseFiles: ["notes.md", "data/export.csv"],
      isCut: false,
      hasUnreadFolder: false,
    });
  });

  it("names the folder itself with an empty path", async () => {
    const folder = temporaryHome();
    mkdirSync(join(folder, ".git"));
    writeFiles(folder, { "a.ts": "" });
    expect(await searchFolder(folder)).toMatchObject({ repositories: [""], looseFiles: [] });
  });

  it("follows no link, and skips node_modules and what is too deep", async () => {
    const folder = temporaryHome();
    const elsewhere = temporaryHome();
    mkdirSync(join(elsewhere, ".git"));
    symlinkSync(elsewhere, join(folder, "link"));
    mkdirSync(join(folder, "node_modules/lib/.git"), { recursive: true });
    mkdirSync(join(folder, "1/2/3/4/5/.git"), { recursive: true });
    mkdirSync(join(folder, "1/2/3/4/5/6/.git"), { recursive: true });
    expect(await searchFolder(folder)).toEqual({
      repositories: ["1/2/3/4/5"],
      looseFiles: ["link"],
      isCut: false,
      hasUnreadFolder: false,
    });
  });

  it("finds nothing in a folder that does not exist yet", async () => {
    const found = await searchFolder(join(temporaryHome(), "none"));
    expect(found).toEqual({
      repositories: [],
      looseFiles: [],
      isCut: false,
      hasUnreadFolder: false,
    });
  });

  it("says that a folder could not be read", async () => {
    const folder = temporaryHome();
    writeFiles(folder, { "closed/a.txt": "", "b.txt": "" });
    chmodSync(join(folder, "closed"), 0o000);
    expect(await searchFolder(folder)).toEqual({
      repositories: [],
      looseFiles: ["b.txt"],
      isCut: false,
      hasUnreadFolder: true,
    });
  });

  it("stops after the given number of folders, and says so", async () => {
    const folder = temporaryHome();
    mkdirSync(join(folder, "a"));
    mkdirSync(join(folder, "b/.git"), { recursive: true });
    expect(await searchFolder(folder, 2)).toEqual({
      repositories: [],
      looseFiles: [],
      isCut: true,
      hasUnreadFolder: false,
    });
  });
});
