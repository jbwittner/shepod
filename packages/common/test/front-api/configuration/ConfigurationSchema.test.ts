import { describe, expect, it } from "vitest";

import { type Configuration, ConfigurationSchema } from "../../../src/index.ts";

const AT = "2026-12-22T10:00:00.000Z";
const CONFIGURATION: Configuration = {
  repository: { url: "https://github.com/me/my-shepod-config", branch: "main" },
  version: { commit: "3f2a91c0d4e5f60718293a4b5c6d7e8f90a1b2c3", readAt: AT },
  lastCheck: { at: AT },
  agents: [
    {
      name: "dev-java",
      isKnown: true,
      profile: "profiles/dev-java",
      skillFolders: ["skills/java"],
    },
  ],
};

/** Tells whether the schema accepts the configuration with these fields replaced. */
function isAccepted(fields: Record<string, unknown>): boolean {
  return ConfigurationSchema.safeParse({ ...CONFIGURATION, ...fields }).success;
}

describe("ConfigurationSchema", () => {
  it("accepts a version in use", () => {
    expect(ConfigurationSchema.parse(CONFIGURATION)).toEqual(CONFIGURATION);
  });

  it("accepts a core without a repository", () => {
    expect(ConfigurationSchema.safeParse({ agents: [] }).success).toBe(true);
  });

  it("accepts the reason of a failed check, since when, and the errors of a version", () => {
    const { version } = CONFIGURATION;

    expect(
      isAccepted({
        lastCheck: { at: AT, error: "The Git host did not answer.", failingSince: AT },
      }),
    ).toBe(true);
    expect(isAccepted({ version: { ...version, error: "`shepod.yaml` is missing" } })).toBe(true);
  });

  it("accepts a name that the core does not know, whatever its format", () => {
    const agent = { name: "Not a DNS label", isKnown: false, skillFolders: [] };

    expect(isAccepted({ agents: [agent] })).toBe(true);
  });

  it("refuses an unknown field", () => {
    expect(isAccepted({ token: "secret" })).toBe(false);
  });
});
