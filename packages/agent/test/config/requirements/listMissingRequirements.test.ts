import { chmodSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HelloSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { listMissingRequirements } from "../../../src/config/requirements.ts";
import { DEMO_HELLO } from "../../helpers.ts";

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
    expect(listMissingRequirements(SECRETS, homeFolder(true), 300)).toEqual([]);
  });

  it("lists the missing tokens and an unwritable home", () => {
    const home = homeFolder(false);
    const secrets = { coreToken: undefined, claudeToken: undefined };
    expect(listMissingRequirements(secrets, home, 300)).toEqual([
      "variable SHEPOD_CORE_TOKEN",
      "variable SHEPOD_CLAUDE_OAUTH_TOKEN",
      `writable home ${home}`,
    ]);
  });

  it("names only the token that is missing", () => {
    const secrets = { ...SECRETS, claudeToken: undefined };
    expect(listMissingRequirements(secrets, homeFolder(true), 300)).toEqual([
      "variable SHEPOD_CLAUDE_OAUTH_TOKEN",
    ]);
  });

  it("says what to correct when the time of a question is wrong, within the contract's length", () => {
    const missing = listMissingRequirements(SECRETS, homeFolder(true), undefined);
    expect(missing).toEqual(["variable SHEPOD_QUESTION_TIMEOUT: 30 to 86400 seconds, 0 or never"]);
    expect(HelloSchema.parse({ ...DEMO_HELLO, missing }).missing).toEqual(missing);
  });

  it("accepts an agent that never asks, and one that waits without a limit", () => {
    const home = homeFolder(true);
    expect(listMissingRequirements(SECRETS, home, 0)).toEqual([]);
    expect(listMissingRequirements(SECRETS, home, "never")).toEqual([]);
  });
});
