import { describe, expect, it } from "vitest";

import { type ConfigurationMessage, ConfigurationMessageSchema } from "../../../src/index.ts";

const FILE = { path: "skills/a/SKILL.md", isExecutable: false, digest: "a".repeat(64) };

const MESSAGE: ConfigurationMessage = {
  type: "configuration",
  id: "b".repeat(64),
  settings: {
    effort: "high",
    permissions: "read-only",
  },
  soul: "Be kind.",
  files: [FILE],
};

/** Tells whether the schema accepts the valid message with these fields changed. */
function isAccepted(changes: Record<string, unknown>): boolean {
  return ConfigurationMessageSchema.safeParse({ ...MESSAGE, ...changes }).success;
}

describe("ConfigurationMessageSchema", () => {
  it("accepts a file with or without its content, but never without its digest", () => {
    expect(ConfigurationMessageSchema.parse(MESSAGE)).toEqual(MESSAGE);
    expect(isAccepted({ files: [{ ...FILE, content: "YQ==" }] })).toBe(true);
    expect(isAccepted({ files: [{ ...FILE, digest: "a" }] })).toBe(false);
    expect(isAccepted({ files: [{ ...FILE, digest: undefined }] })).toBe(false);
  });

  it.each([{ provider: "claude" }, { model: "claude-opus-5-6" }])(
    "refuses %j in its settings",
    (setting) => {
      expect(isAccepted({ settings: { ...MESSAGE.settings, ...setting } })).toBe(false);
    },
  );

  it("refuses a file outside the profile, missing permissions and an unknown field", () => {
    expect(isAccepted({ files: [{ ...FILE, path: "../x" }] })).toBe(false);
    expect(isAccepted({ settings: {} })).toBe(false);
    expect(isAccepted({ commit: "a".repeat(40) })).toBe(false);
  });
});
