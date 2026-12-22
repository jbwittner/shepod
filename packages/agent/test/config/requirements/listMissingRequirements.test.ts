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

/** The secrets of an agent that has them all. */
const SECRETS = { coreToken: "core", claudeToken: "claude" };

describe("listMissingRequirements", () => {
  it("is empty with both tokens and a writable home", () => {
    expect(listMissingRequirements(SECRETS, homeFolder(true))).toEqual([]);
  });

  it("lists the missing tokens and an unwritable home", () => {
    const home = homeFolder(false);
    const secrets = { coreToken: undefined, claudeToken: undefined };
    expect(listMissingRequirements(secrets, home)).toEqual([
      "variable SHEPOD_CORE_TOKEN",
      "variable SHEPOD_CLAUDE_OAUTH_TOKEN",
      `writable home ${home}`,
    ]);
  });

  it("names only the token that is missing", () => {
    const secrets = { ...SECRETS, claudeToken: undefined };
    expect(listMissingRequirements(secrets, homeFolder(true))).toEqual([
      "variable SHEPOD_CLAUDE_OAUTH_TOKEN",
    ]);
  });
});
