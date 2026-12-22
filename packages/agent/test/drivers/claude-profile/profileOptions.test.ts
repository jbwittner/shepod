import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { profileOptions } from "../../../src/drivers/claude-profile.ts";
import { SETTINGS, temporaryHome } from "../../helpers.ts";

const FOLDER = "/home/node/sessions/one";

describe("profileOptions", () => {
  it("leaves Claude Code's own settings without a profile", () => {
    expect(profileOptions(undefined, FOLDER)).toStrictEqual({
      settingSources: ["project"],
      systemPrompt: { type: "preset", preset: "claude_code" },
    });
  });

  it("gives the settings, SOUL.md for this turn too, and the folder of the skills", () => {
    const settings = {
      ...SETTINGS,
      maxTurns: 12,
      description: "Java",
    };
    const profile = { settings, soul: "Be kind.", folder: "/home/node/.shepod/profile" };

    expect(profileOptions(profile, FOLDER)).toStrictEqual({
      settingSources: ["project"],
      systemPrompt: {
        type: "preset",
        preset: "claude_code",
        append: "Be kind.",
        snapshot: false,
      },
      plugins: [{ type: "local", path: "/home/node/.shepod/profile" }],
      model: "claude-opus-5-6",
      effort: "high",
      maxTurns: 12,
    });
  });

  it("does not snapshot the instructions of a profile without SOUL.md: it may have had one", () => {
    const profile = {
      settings: { ...SETTINGS, permissions: "all" as const },
      soul: undefined,
      folder: "/p",
    };

    expect(profileOptions(profile, FOLDER)).toStrictEqual({
      settingSources: ["project"],
      systemPrompt: { type: "preset", preset: "claude_code", snapshot: false },
      plugins: [{ type: "local", path: "/p" }],
      model: "claude-opus-5-6",
      effort: "high",
    });
  });

  it("closes every way to run a command or write a file to a read-only agent", () => {
    const profile = {
      settings: { ...SETTINGS, permissions: "read-only" as const },
      soul: undefined,
      folder: "/p",
    };

    expect(profileOptions(profile, FOLDER)).toMatchObject({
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

  it("gives a read-only agent the CLAUDE.md of its folder, after SOUL.md, since it loads no settings", () => {
    const folder = temporaryHome();
    writeFileSync(join(folder, "CLAUDE.md"), "Use tabs.");
    const settings = { ...SETTINGS, permissions: "read-only" as const };

    expect(profileOptions({ settings, soul: "Be kind.", folder: "/p" }, folder)).toMatchObject({
      systemPrompt: { append: "Be kind.\n\nUse tabs." },
    });
    expect(profileOptions({ settings, soul: undefined, folder: "/p" }, folder)).toMatchObject({
      systemPrompt: { append: "Use tabs." },
    });
  });

  it("ignores a CLAUDE.md that cannot be read", () => {
    const folder = temporaryHome();
    mkdirSync(join(folder, "CLAUDE.md"));
    const settings = { ...SETTINGS, permissions: "read-only" as const };

    expect(
      profileOptions({ settings, soul: undefined, folder: "/p" }, folder).systemPrompt,
    ).not.toHaveProperty("append");
  });
});
