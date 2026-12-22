import { ProfileSettingsSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { checkSettings } from "../../../src/configuration/document.ts";

/** Checks these settings of a profile. */
function check(value: unknown): unknown {
  return checkSettings("profiles/sre/profile.yaml", ProfileSettingsSchema, value);
}

describe("checkSettings", () => {
  it("gives the settings, with their defaults", () => {
    expect(check({ model: "opus" })).toEqual({ model: "opus", permissions: "all" });
  });

  it.each([
    [{ provider: "SECRET" }, "`provider` must be claude"],
    [{ effort: "SECRET" }, "`effort` must be low, medium, high, xhigh or max"],
    [{ permission: "read-only" }, "unknown setting `permission`"],
    [{ maxTurns: 5000 }, "`maxTurns` must be at most 1000"],
    [{ maxTurns: 0 }, "`maxTurns` must be at least 1"],
    [{ maxTurns: "SECRET" }, "`maxTurns` must be a number"],
    [{ description: "SECRET".repeat(100) }, "`description` must hold at most 200 characters"],
    [{ model: "--SECRET" }, "`model` has an unsupported format"],
    ["SECRET", "settings are expected"],
  ])("explains %j without quoting the value", (value, message) => {
    expect(() => check(value)).toThrow(`\`profiles/sre/profile.yaml\`: ${message}`);
    expect(() => check(value)).not.toThrow(/SECRET/);
  });

  it("names a nested setting, and one that is missing", () => {
    const schema = z.strictObject({ version: z.literal(1), skills: z.array(z.string()).max(1) });

    expect(() => checkSettings("s.yaml", schema, { skills: [] })).toThrow(
      "`s.yaml`: `version` is missing",
    );
    expect(() => checkSettings("s.yaml", schema, { version: 2, skills: [] })).toThrow(
      "`s.yaml`: `version` must be 1",
    );
    expect(() => checkSettings("s.yaml", schema, { version: 1, skills: [3] })).toThrow(
      "`s.yaml`: `skills.0` must be a text",
    );
    expect(() => checkSettings("s.yaml", schema, { version: 1, skills: ["a", "b"] })).toThrow(
      "`s.yaml`: `skills` must hold at most 1 items",
    );
  });
});
