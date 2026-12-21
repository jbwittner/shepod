import { chmodSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { listMissingRequirements } from "../../../src/config/requirements.ts";

/** A new empty folder, writable unless told otherwise. */
function homeFolder(isWritable: boolean): string {
  const home = mkdtempSync(join(tmpdir(), "shepod-home-"));
  if (!isWritable) {
    chmodSync(home, 0o500);
  }
  return home;
}

describe("listMissingRequirements", () => {
  it("is empty with a token and a writable home", () => {
    expect(listMissingRequirements(() => "token", homeFolder(true))).toEqual([]);
  });

  it("lists the missing token and an unwritable home", () => {
    const home = homeFolder(false);
    expect(listMissingRequirements(() => undefined, home)).toEqual([
      "variable SHEPOD_CORE_TOKEN",
      `writable home ${home}`,
    ]);
  });
});
