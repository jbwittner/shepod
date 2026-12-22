import { describe, expect, it } from "vitest";

import { ProfileSettingsSchema } from "../../../src/index.ts";

/** The settings that a profile must hold. */
const REQUIRED = { provider: "claude", model: "claude-opus-5-6", effort: "high" };

/** Tells whether the schema accepts these settings, beside the required ones. */
function isAccepted(settings: Record<string, unknown>): boolean {
  return ProfileSettingsSchema.safeParse({ ...REQUIRED, ...settings }).success;
}

describe("ProfileSettingsSchema", () => {
  it("gives every right to a profile that sets no permissions", () => {
    expect(ProfileSettingsSchema.parse(REQUIRED)).toEqual({ ...REQUIRED, permissions: "all" });
  });

  it.each(["provider", "model", "effort"])("refuses a profile without %s", (name) => {
    expect(ProfileSettingsSchema.safeParse({ ...REQUIRED, [name]: undefined }).success).toBe(false);
  });

  it.each(["claude-opus-5-6", "claude-opus-5-6[1m]", "claude-haiku-4-5-20251001"])(
    "accepts the full name of a model %s",
    (model) => {
      expect(isAccepted({ model })).toBe(true);
    },
  );

  it.each([
    "opus",
    "claude-3-5-sonnet-latest",
    "sonnet",
    "opus[1m]",
    "default",
    "claude-opus",
    "gpt-5",
    "claude-opus-5 --x",
  ])("refuses %s, which is not the full name of a model", (model) => {
    expect(isAccepted({ model })).toBe(false);
  });

  it("keeps every setting", () => {
    const settings = {
      description: "Java developer",
      provider: "claude",
      model: "claude-opus-5-6[1m]",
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

  it("accepts the only provider there is a driver for", () => {
    expect(isAccepted({ provider: "claude" })).toBe(true);
    expect(isAccepted({ provider: "codex" })).toBe(false);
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

  it.each(["", "--help", "two words", `claude-5${"a".repeat(129)}`])(
    "refuses the model %j",
    (model) => {
      expect(isAccepted({ model })).toBe(false);
    },
  );
});
