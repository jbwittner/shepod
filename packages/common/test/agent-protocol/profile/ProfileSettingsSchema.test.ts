import { describe, expect, it } from "vitest";

import { ProfileSettingsSchema } from "../../../src/index.ts";

/** Tells whether the schema accepts this value. */
function isAccepted(value: unknown): boolean {
  return ProfileSettingsSchema.safeParse(value).success;
}

describe("ProfileSettingsSchema", () => {
  it("gives every right to a profile that says nothing", () => {
    expect(ProfileSettingsSchema.parse({})).toEqual({ permissions: "all" });
  });

  it("keeps every setting", () => {
    const settings = {
      description: "Java developer",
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

  it.each(["opus", "claude-sonnet-5-6", "us.anthropic.claude:0", "vendor/model@2"])(
    "accepts the model %s",
    (model) => {
      expect(isAccepted({ model })).toBe(true);
    },
  );

  it.each(["", "--help", "two words", "a".repeat(129)])("refuses the model %j", (model) => {
    expect(isAccepted({ model })).toBe(false);
  });
});
