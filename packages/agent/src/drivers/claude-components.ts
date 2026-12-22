import { readdirSync, readFileSync } from "node:fs";
import { join, parse } from "node:path";

import type { SDKSystemMessage } from "@anthropic-ai/claude-agent-sdk";
import { log, ProfileFolder } from "@jbwittner/shepod-common";

/** What Claude Code puts before the names of a profile's components: the name of the profile's folder. */
const PROFILE_PREFIX = "profile:";

/** How the user reads what a component is. */
const SKILL_LABEL = "skill";
const SUBAGENT_LABEL = "sub-agent";

/** The file that makes a folder a skill. */
const SKILL_FILE = "SKILL.md";

/** The header of a Markdown file, after the invisible mark that some editors write first. */
const HEADER = /^\uFEFF?---\r?\n[\s\S]*?\n---/;

/** A skill that only the model may call: Claude Code loads it, but does not announce it. */
const HIDDEN_FROM_USER = /^["']?user-invocable["']?\s*:(?!\s*["']?true\b)/im;

/** The characters that Claude Code replaces by a dash in the name of a skill. */
const REPLACED_CHARACTERS = /[^a-z0-9_-]/gi;

/**
 * The skills and the sub-agents of this folder that Claude Code must announce when it loads them,
 * named as it does, such as "skill profile:java". Never throws: what cannot be read is left out.
 */
export function listComponents(folder: string): string[] {
  const components: string[] = [];
  const skillsFolder = join(folder, ProfileFolder.skills);
  for (const name of readFolder(skillsFolder)) {
    if (isAnnounced(join(skillsFolder, name, SKILL_FILE))) {
      const claudeName = name.replace(REPLACED_CHARACTERS, "-");
      components.push(`${SKILL_LABEL} ${PROFILE_PREFIX}${claudeName}`);
    }
  }
  for (const name of readFolder(join(folder, ProfileFolder.subagents))) {
    components.push(`${SUBAGENT_LABEL} ${PROFILE_PREFIX}${parse(name).name}`);
  }
  return components.sort();
}

/**
 * Those of the components listed before Claude Code started that it did not announce. One that is
 * no longer in the folder is ignored: a new version was installed in the meantime.
 */
export function missingComponents(
  installed: readonly string[],
  folder: string,
  { skills, agents = [] }: Pick<SDKSystemMessage, "skills" | "agents">,
): string[] {
  const announced = new Set([
    ...skills.map((name) => `${SKILL_LABEL} ${name}`),
    ...agents.map((name) => `${SUBAGENT_LABEL} ${name}`),
  ]);
  const current = new Set(listComponents(folder));
  return installed.filter((component) => !announced.has(component) && current.has(component));
}

/** Whether Claude Code announces the skill of this file; false when the file cannot be read. */
function isAnnounced(path: string): boolean {
  let isListed = false;
  try {
    const header = HEADER.exec(readFileSync(path, "utf8"))?.[0] ?? "";
    isListed = !HIDDEN_FROM_USER.test(header);
  } catch (error: unknown) {
    log("warn", "a skill was not read", { reason: String(error) });
  }
  return isListed;
}

/** The names in this folder; none when it does not exist. */
function readFolder(folder: string): string[] {
  let names: string[] = [];
  try {
    names = readdirSync(folder);
  } catch {
    // A profile without skills or without sub-agents has no folder for them.
  }
  return names;
}
