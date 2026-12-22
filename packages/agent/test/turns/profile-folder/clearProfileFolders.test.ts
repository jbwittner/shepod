import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { clearProfileFolders, writeProfileFolder } from "../../../src/turns/profile-folder.ts";
import { temporaryHome } from "../../helpers.ts";

describe("clearProfileFolders", () => {
  it("removes the profiles that an agent killed during its turns left, and nothing else", () => {
    const home = temporaryHome();
    writeProfileFolder(home, "one", []);
    writeProfileFolder(home, "two", []);
    mkdirSync(join(home, "sessions"));

    clearProfileFolders(home);

    expect(existsSync(join(home, "profiles"))).toBe(false);
    expect(existsSync(join(home, "sessions"))).toBe(true);
  });

  it("does nothing without a profile, and does not fail on one that cannot be deleted", () => {
    const home = temporaryHome();
    expect(() => {
      clearProfileFolders(home);
    }).not.toThrow();

    const locked = join(home, "profiles", "one");
    mkdirSync(locked, { recursive: true });
    writeFileSync(join(locked, "module"), "old");
    chmodSync(locked, 0o555);
    expect(() => {
      clearProfileFolders(home);
    }).not.toThrow();
  });
});
