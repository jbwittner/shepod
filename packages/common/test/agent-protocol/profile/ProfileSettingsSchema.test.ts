import { describe, expect, it } from "vitest";

import { ProfileSettingsSchema } from "../../../src/index.ts";

/** The settings that a profile must hold. */
const REQUIRED = { effort: "high" };

/** Tells whether the schema accepts these settings, beside the required ones. */
function isAccepted(settings: Record<string, unknown>): boolean {
  return ProfileSettingsSchema.safeParse({ ...REQUIRED, ...settings }).success;
}

describe("ProfileSettingsSchema", () => {
  it("gives every right to a profile that sets no permissions", () => {
    expect(ProfileSettingsSchema.parse(REQUIRED)).toEqual({ ...REQUIRED, permissions: "all" });
  });

  it("refuses a profile without effort", () => {
    expect(ProfileSettingsSchema.safeParse({}).success).toBe(false);
  });

  it.each([{ provider: "claude" }, { model: "claude-opus-5-6" }])(
    "refuses %j, which is now a variable of the agent",
    (setting) => {
      expect(isAccepted(setting)).toBe(false);
    },
  );

  it("keeps every setting", () => {
    const settings = {
      description: "Java developer",
      effort: "xhigh",
      maxTurns: 40,
      permissions: "read-only",
    };

    expect(ProfileSettingsSchema.parse(settings)).toEqual(settings);
  });

  it.each(["permission", "sdk", "github"])("refuses the unknown setting %s", (name) => {
    expect(isAccepted({ [name]: "read-only" })).toBe(false);
  });

  it("bounds the description", () => {
    expect(isAccepted({ description: "a".repeat(200) })).toBe(true);
    expect(isAccepted({ description: "a".repeat(201) })).toBe(false);
  });

  it.each([0, 1001, 1.5, "10", null])("refuses maxTurns %j", (maxTurns) => {
    expect(isAccepted({ maxTurns })).toBe(false);
  });

  it.each([1, 1000])("accepts maxTurns %j", (maxTurns) => {
    expect(isAccepted({ maxTurns })).toBe(true);
  });

  it.each(["low", "medium", "high", "xhigh", "max"])("accepts the effort %s", (effort) => {
    expect(isAccepted({ effort })).toBe(true);
  });

  it.each([{ effort: "highest" }, { permissions: "readonly" }, { permissions: null }])(
    "refuses %j",
    (settings) => {
      expect(isAccepted(settings)).toBe(false);
    },
  );
});
