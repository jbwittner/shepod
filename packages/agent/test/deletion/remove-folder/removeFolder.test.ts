import { chmodSync, existsSync, mkdirSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { removeFolder } from "../../../src/deletion/remove-folder.ts";
import { temporaryHome, writeFiles } from "../../helpers.ts";

describe("removeFolder", () => {
  it("removes a folder with all that it holds, and does nothing when there is none", async () => {
    const folder = join(temporaryHome(), "conversation");
    writeFiles(folder, { "a/b/c.txt": "", ".hidden": "" });
    await removeFolder(folder);
    expect(existsSync(folder)).toBe(false);
    await removeFolder(folder);
  });

  it("removes the links, never what they name", async () => {
    const home = temporaryHome();
    const elsewhere = join(home, "elsewhere");
    writeFiles(elsewhere, { "kept.txt": "" });
    const folder = join(home, "conversation");
    mkdirSync(folder);
    symlinkSync(elsewhere, join(folder, "link"));
    await removeFolder(folder);
    symlinkSync(elsewhere, folder);
    await removeFolder(folder);
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(join(elsewhere, "kept.txt"))).toBe(true);
  });

  it("removes folders that cannot be written nor read, as the module cache of Go", async () => {
    const home = temporaryHome();
    const elsewhere = join(home, "elsewhere");
    mkdirSync(elsewhere, { mode: 0o500 });
    const folder = join(home, "conversation");
    writeFiles(folder, { "cache/module/a.go": "", "closed/b.txt": "" });
    symlinkSync(elsewhere, join(folder, "cache/link"));
    chmodSync(join(folder, "cache/module"), 0o555);
    chmodSync(join(folder, "cache"), 0o555);
    chmodSync(join(folder, "closed"), 0o000);
    await removeFolder(folder);
    expect(existsSync(folder)).toBe(false);
    // The rights of what a link names do not change.
    expect(statSync(elsewhere).mode & 0o777).toBe(0o500);
  });

  it("rejects when something stays", async () => {
    const parent = join(temporaryHome(), "parent");
    writeFiles(parent, { "conversation/a.txt": "" });
    chmodSync(parent, 0o555);
    await expect(removeFolder(join(parent, "conversation"))).rejects.toMatchObject({
      code: "EACCES",
    });
  });
});
