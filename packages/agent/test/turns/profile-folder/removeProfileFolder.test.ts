import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { removeProfileFolder, writeProfileFolder } from "../../../src/turns/profile-folder.ts";
import { temporaryHome } from "../../helpers.ts";

describe("removeProfileFolder", () => {
  it("removes the profile of this conversation only", () => {
    const home = temporaryHome();
    writeProfileFolder(home, "one", []);
    const other = writeProfileFolder(home, "two", []);

    removeProfileFolder(home, "one");

    expect(existsSync(join(home, "profiles", "one"))).toBe(false);
    expect(existsSync(other)).toBe(true);
  });

  it("does nothing when there is none", () => {
    expect(() => {
      removeProfileFolder(temporaryHome(), "one");
    }).not.toThrow();
  });
});
