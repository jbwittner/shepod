import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { clearRemovedFolders, updateProfileFolder } from "../../../src/profile/profile-folder.ts";
import { temporaryHome } from "../../helpers.ts";

describe("clearRemovedFolders", () => {
  it("removes the old profiles that could not be deleted before, and nothing else", () => {
    const home = temporaryHome();
    const folder = updateProfileFolder(home, "Be kind.", []);
    mkdirSync(join(home, ".shepod/removed-profile-1", "x"), { recursive: true });
    mkdirSync(join(home, "sessions"));

    clearRemovedFolders(home);

    expect(existsSync(join(home, ".shepod/removed-profile-1"))).toBe(false);
    expect(existsSync(join(folder, "SOUL.md"))).toBe(true);
    expect(existsSync(join(home, "sessions"))).toBe(true);
  });

  it("never fails, even on a folder that cannot be deleted or a missing home", () => {
    const home = temporaryHome();
    const locked = join(home, ".shepod/removed-profile-1");
    mkdirSync(locked, { recursive: true });
    const next = join(home, ".shepod/removed-profile-2");
    mkdirSync(next);
    writeFileSync(join(locked, "module"), "old");
    chmodSync(locked, 0o555);

    expect(() => {
      clearRemovedFolders(home);
      clearRemovedFolders(join(home, "missing"));
    }).not.toThrow();
    expect(existsSync(next)).toBe(false);
  });
});
