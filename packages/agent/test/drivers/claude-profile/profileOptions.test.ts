import { describe, expect, it } from "vitest";

import { profileOptions } from "../../../src/drivers/claude-profile.ts";
import { SETTINGS } from "../../helpers.ts";

/** The model of the turn, which is not the one of SETTINGS. */
const MODEL = "claude-sonnet-5-6";

describe("profileOptions", () => {
  it("sets only the model without a profile", () => {
    expect(profileOptions(undefined, MODEL)).toStrictEqual({
      settingSources: ["project"],
      systemPrompt: { type: "preset", preset: "claude_code" },
      model: "claude-sonnet-5-6",
    });
  });

  it("gives the settings but their model, SOUL.md for this turn too, and the folder of the skills", () => {
    const settings = {
      ...SETTINGS,
      maxTurns: 12,
      description: "Java",
    };
    const profile = {
      settings,
      soul: "Be kind.",
      subagents: [],
      folder: "/home/node/.shepod/profile",
    };

    expect(profileOptions(profile, MODEL)).toStrictEqual({
      settingSources: ["project"],
      systemPrompt: {
        type: "preset",
        preset: "claude_code",
        append: "Be kind.",
        snapshot: false,
      },
      plugins: [{ type: "local", path: "/home/node/.shepod/profile" }],
      model: "claude-sonnet-5-6",
      effort: "high",
      maxTurns: 12,
    });
  });

  it("does not snapshot the instructions of a profile without SOUL.md: it may have had one", () => {
    const profile = {
      settings: SETTINGS,
      soul: undefined,
      subagents: [],
      folder: "/p",
    };

    expect(profileOptions(profile, MODEL)).toStrictEqual({
      settingSources: ["project"],
      systemPrompt: { type: "preset", preset: "claude_code", snapshot: false },
      plugins: [{ type: "local", path: "/p" }],
      model: "claude-sonnet-5-6",
      effort: "high",
    });
  });
});
