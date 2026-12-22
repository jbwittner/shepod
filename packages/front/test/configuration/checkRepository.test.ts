import { describe, expect, it } from "vitest";

import { checkRepository } from "../../src/lib/configuration.ts";
import { answering, configurationOf, unreachable } from "../helpers.ts";

describe("checkRepository", () => {
  it.each([
    ["new_version", "A new version is in use."],
    ["unchanged", "Nothing new."],
  ])("gives the configuration and the words for %s", async (outcome, message) => {
    const configuration = configurationOf();
    const core = answering(200, { outcome, configuration });
    expect(await checkRepository(core.fetcher)).toEqual({ configuration, message });
    expect(core.sent).toEqual([
      { path: "/api/configuration/check", method: "POST", body: undefined },
    ]);
  });

  it("says that the check failed: the page's warning gives the reason", async () => {
    const lastCheck = { at: "2026-12-22T10:00:00.000Z", error: "The Git host cannot be reached." };
    const configuration = configurationOf({ lastCheck });
    const core = answering(200, { outcome: "failed", configuration });
    expect(await checkRepository(core.fetcher)).toEqual({
      configuration,
      message: "The check failed.",
    });
  });

  it("says that the core cannot be reached, or that the session has ended", async () => {
    const message = "The core cannot be reached. Try again in a moment.";
    expect(await checkRepository(unreachable())).toEqual({ configuration: undefined, message });
    expect(await checkRepository(answering(500).fetcher)).toEqual({
      configuration: undefined,
      message,
    });
    expect((await checkRepository(answering(401).fetcher)).message).toBe(
      "Your session has ended. Sign in again.",
    );
  });
});
