import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { cutText, Permissions } from "@jbwittner/shepod-common";

import type { DriverProfile } from "../turns/agent-driver.ts";
import { QUESTION_TOOL } from "./claude-questions.ts";

/** The tools of a read-only agent: none of them runs a command or writes a file. */
const READ_ONLY_TOOLS = ["Read", "Grep", "Glob", "WebFetch", "WebSearch", "Agent", "Skill"];

/**
 * What closes the other routes: the hooks, the commands embedded in a skill, and a sub-agent isolated
 * in a worktree, which writes files. Checked by scripts/check-read-only.ts with the real Claude Code.
 */
const READ_ONLY_SETTINGS: Options["settings"] = {
  disableAllHooks: true,
  disableSkillShellExecution: true,
  permissions: { deny: ["Agent(isolation:worktree)", "Agent(isolation:remote)"] },
};

/** The instructions that a repository gives to Claude. */
const INSTRUCTIONS_FILE = "CLAUDE.md";

/** Longest part of these instructions given to a read-only agent. */
const INSTRUCTIONS_MAX_LENGTH = 40_000;

/** Between SOUL.md and these instructions. */
const PARAGRAPH_BREAK = "\n\n";

/**
 * The options of the SDK that depend on the profile, for a turn with this model, in this folder,
 * which can ask the user or not. The model that the profile names is ignored.
 */
export function profileOptions(
  profile: DriverProfile | undefined,
  model: string,
  folder: string,
  canAsk: boolean,
): Options {
  const systemPrompt: Extract<Options["systemPrompt"], { type: "preset" }> = {
    type: "preset",
    preset: "claude_code",
  };
  const options: Options = { settingSources: ["project"], systemPrompt, model };
  if (profile !== undefined) {
    const { effort, maxTurns, permissions } = profile.settings;
    const instructions: string[] = [];
    if (profile.soul !== undefined) {
      instructions.push(profile.soul);
    }
    if (permissions === Permissions.readOnly) {
      // The project's settings may hold a command to run, such as apiKeyHelper: none is loaded.
      options.settingSources = [];
      options.tools = [...READ_ONLY_TOOLS];
      if (canAsk) {
        options.tools.push(QUESTION_TOOL);
      }
      options.settings = READ_ONLY_SETTINGS;
      options.strictMcpConfig = true;
      const projectInstructions = readInstructions(folder);
      if (projectInstructions !== "") {
        instructions.push(projectInstructions);
      }
    }
    if (instructions.length > 0) {
      systemPrompt.append = instructions.join(PARAGRAPH_BREAK);
    }
    // Otherwise a conversation keeps the instructions of its first turn for ever.
    systemPrompt.snapshot = false;
    options.plugins = [{ type: "local", path: profile.folder }];
    options.effort = effort;
    if (maxTurns !== undefined) {
      options.maxTurns = maxTurns;
    }
  }
  return options;
}

/** The CLAUDE.md of this folder, which Claude Code does not load without its settings; empty without one. */
function readInstructions(folder: string): string {
  let instructions = "";
  try {
    instructions = readFileSync(join(folder, INSTRUCTIONS_FILE), "utf8");
  } catch {
    // Most often there is none.
  }
  return cutText(instructions, INSTRUCTIONS_MAX_LENGTH);
}
