import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { profileOptions } from "../../../src/drivers/claude-profile.ts";
import { SETTINGS, temporaryHome } from "../../helpers.ts";

const FOLDER = "/home/node/sessions/one";

/** The model of the turn, which is not the one of SETTINGS. */
const MODEL = "claude-sonnet-5-6";

describe("profileOptions", () => {
  it("sets only the model without a profile", () => {
    expect(profileOptions(undefined, MODEL, FOLDER, false)).toStrictEqual({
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

    expect(profileOptions(profile, MODEL, FOLDER, false)).toStrictEqual({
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
      settings: { ...SETTINGS, permissions: "all" as const },
      soul: undefined,
      subagents: [],
      folder: "/p",
    };

    expect(profileOptions(profile, MODEL, FOLDER, false)).toStrictEqual({
      settingSources: ["project"],
      systemPrompt: { type: "preset", preset: "claude_code", snapshot: false },
      plugins: [{ type: "local", path: "/p" }],
      model: "claude-sonnet-5-6",
      effort: "high",
    });
  });

  it("closes every way to run a command or write a file to a read-only agent", () => {
    const profile = {
      settings: { ...SETTINGS, permissions: "read-only" as const },
      soul: undefined,
      subagents: [],
      folder: "/p",
    };

    expect(profileOptions(profile, MODEL, FOLDER, false)).toMatchObject({
      settingSources: [],
      tools: ["Read", "Grep", "Glob", "WebFetch", "WebSearch", "Agent", "Skill"],
      strictMcpConfig: true,
      settings: {
        disableAllHooks: true,
        disableSkillShellExecution: true,
        permissions: { deny: ["Agent(isolation:worktree)", "Agent(isolation:remote)"] },
      },
    });
  });

  it("gives a read-only agent the questions, and nothing more, when it can ask", () => {
    const settings = { ...SETTINGS, permissions: "read-only" as const };
    const profile = { settings, soul: undefined, subagents: [], folder: "/p" };
    const silent = profileOptions(profile, MODEL, FOLDER, false);

    expect(profileOptions(profile, MODEL, FOLDER, true)).toStrictEqual({
      ...silent,
      tools: ["Read", "Grep", "Glob", "WebFetch", "WebSearch", "Agent", "Skill", "AskUserQuestion"],
    });
    // The list of one turn does not change that of the next.
    expect(profileOptions(profile, MODEL, FOLDER, false)).toStrictEqual(silent);
  });

  it.each([true, false])(
    "leaves every tool to an agent with every permission, whether it can ask or not (%s)",
    (canAsk) => {
      const profile = { settings: SETTINGS, soul: undefined, subagents: [], folder: "/p" };

      expect(profileOptions(profile, MODEL, FOLDER, canAsk)).not.toHaveProperty("tools");
    },
  );

  it("gives a read-only agent the CLAUDE.md of its folder, after SOUL.md, since it loads no settings", () => {
    const folder = temporaryHome();
    writeFileSync(join(folder, "CLAUDE.md"), "Use tabs.");
    const settings = { ...SETTINGS, permissions: "read-only" as const };

    expect(
      profileOptions(
        { settings, soul: "Be kind.", subagents: [], folder: "/p" },
        MODEL,
        folder,
        false,
      ),
    ).toMatchObject({
      systemPrompt: { append: "Be kind.\n\nUse tabs." },
    });
    expect(
      profileOptions(
        { settings, soul: undefined, subagents: [], folder: "/p" },
        MODEL,
        folder,
        false,
      ),
    ).toMatchObject({
      systemPrompt: { append: "Use tabs." },
    });
  });

  it("ignores a CLAUDE.md that leads out of the folder: a repository would have any file sent", () => {
    const folder = temporaryHome();
    const secret = join(temporaryHome(), "secret");
    writeFileSync(secret, "secret");
    symlinkSync(secret, join(folder, "CLAUDE.md"));
    const settings = { ...SETTINGS, permissions: "read-only" as const };

    expect(
      profileOptions(
        { settings, soul: undefined, subagents: [], folder: "/p" },
        MODEL,
        folder,
        false,
      ).systemPrompt,
    ).not.toHaveProperty("append");
  });

  it("ignores a CLAUDE.md that cannot be read", () => {
    const folder = temporaryHome();
    mkdirSync(join(folder, "CLAUDE.md"));
    const settings = { ...SETTINGS, permissions: "read-only" as const };

    expect(
      profileOptions(
        { settings, soul: undefined, subagents: [], folder: "/p" },
        MODEL,
        folder,
        false,
      ).systemPrompt,
    ).not.toHaveProperty("append");
  });
});
