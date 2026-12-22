import { describe, expect, it } from "vitest";

import { configurationWarning } from "../../src/lib/configuration.ts";
import { configurationOf } from "../helpers.ts";

const LATER = Date.parse("2026-12-22T12:30:00.000Z");
const FAILED = {
  at: "2026-12-22T12:29:50.000Z",
  error: "The Git host cannot be reached.",
  failingSince: "2026-12-22T10:00:00.000Z",
};

describe("configurationWarning", () => {
  it("is undefined when all is well", () => {
    expect(configurationWarning(configurationOf(), LATER)).toBeUndefined();
    expect(configurationWarning({ agents: [], skills: [] }, LATER)).toBeUndefined();
  });

  it("says why the checks fail and for how long, and that the last version stays in use", () => {
    expect(configurationWarning(configurationOf({ lastCheck: FAILED }), LATER)).toBe(
      "The checks have been failing for 2 h: The Git host cannot be reached. The last version read stays in use.",
    );
  });

  it("does not promise a version when none was ever read", () => {
    const configuration = configurationOf({ lastCheck: FAILED });
    delete configuration.version;
    expect(configurationWarning(configuration, LATER)).toBe(
      "The checks have been failing for 2 h: The Git host cannot be reached. No agent can take a message until the repository is read once.",
    );
  });

  it("gives the error of a check without a date: the database failed, not the repository", () => {
    const lastCheck = { at: FAILED.at, error: "The database is unavailable." };
    expect(configurationWarning(configurationOf({ lastCheck }), LATER)).toBe(
      "The last check failed: The database is unavailable. The last version read stays in use.",
    );
  });

  it("gives first the error of the whole version, which stops every agent", () => {
    const version = {
      commit: "a".repeat(40),
      readAt: "2026-12-22T10:00:00.000Z",
      error: "`shepod.yaml` is missing",
    };
    expect(configurationWarning(configurationOf({ version, lastCheck: FAILED }), LATER)).toBe(
      "No agent can take a message: `shepod.yaml` is missing",
    );
  });
});
