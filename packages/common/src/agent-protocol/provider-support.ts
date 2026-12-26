import { Permissions, type TurnConfiguration } from "./profile.ts";
import { AgentProvider, type AgentProviderValue } from "./provider.ts";

/** What a configuration imposes on a turn. */
export type ProviderSettings = Pick<TurnConfiguration, "settings" | "soul" | "subagents" | "files">;

/** The SKILL.md of a skill, whose name is that of its folder; not one deeper in that folder. */
const SKILL_FILE = /^skills\/([^/]+)\/SKILL\.md$/;

/** The header of a file, whose bytes are read as one character each: a byte order mark makes three. */
const HEADER = /^(?:\u00ef\u00bb\u00bf)?---[^\n]*\n([\s\S]*?)\n---/;

/** Reserves a skill to the user, whatever its value but a plain "false": YAML has many ways to say yes. */
const USER_ONLY = /disable-model-invocation["']?\s*:(?![ \t]*["']?false\b)/i;

/** What the user reads for a setting of unsupportedSetting(): only Codex lacks some today. */
export function unsupportedSettingMessage(setting: string): string {
  return `Codex agents cannot apply ${setting} yet.`;
}

/**
 * The first setting that this provider cannot apply yet, as the user reads it: the core and the
 * agent refuse it with the same words. Undefined when it applies them all.
 */
export function unsupportedSetting(
  provider: AgentProviderValue,
  configuration: ProviderSettings,
): string | undefined {
  const { settings, subagents, files } = configuration;
  const userOnlySkill = findUserOnlySkill(files);
  let setting: string | undefined;
  if (provider !== AgentProvider.codex) {
    setting = undefined;
  } else if (settings.permissions === Permissions.readOnly) {
    setting = `permissions: ${Permissions.readOnly}`;
  } else if (userOnlySkill !== undefined) {
    // Codex would offer it to the model all the same.
    setting = `disable-model-invocation of the skill ${userOnlySkill}`;
  } else if (subagents.length > 0) {
    setting = "the sub-agents";
  }
  return setting;
}

/** The name of the first skill that only the user may call; undefined when there is none. */
function findUserOnlySkill(files: ProviderSettings["files"]): string | undefined {
  let userOnlySkill: string | undefined;
  for (const { path, content } of files) {
    const name = SKILL_FILE.exec(path)?.[1];
    if (userOnlySkill === undefined && name !== undefined) {
      const header = HEADER.exec(atob(content))?.[1] ?? "";
      if (USER_ONLY.test(header)) {
        userOnlySkill = name;
      }
    }
  }
  return userOnlySkill;
}
