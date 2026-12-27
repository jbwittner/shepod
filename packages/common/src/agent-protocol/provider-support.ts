import { Permissions, type Subagent, type TurnConfiguration } from "./profile.ts";
import { AgentProvider, type AgentProviderValue } from "./provider.ts";

/** What a configuration imposes on a turn. */
export type ProviderSettings = Pick<TurnConfiguration, "settings" | "soul" | "subagents" | "files">;

/** The SKILL.md of a skill, whose name is that of its folder; not one deeper in that folder. */
const SKILL_FILE = /^skills\/([^/]+)\/SKILL\.md$/;

/** The header of a file, whose bytes are read as one character each: a byte order mark makes three. */
const HEADER = /^(?:\u00ef\u00bb\u00bf)?---[^\n]*\n([\s\S]*?)\n---/;

/** Reserves a skill to the user, whatever its value but a plain "false": YAML has many ways to say yes. */
const USER_ONLY = /disable-model-invocation["']?\s*:(?![ \t]*["']?false\b)/i;

/** The limits of a sub-agent that Codex has no way to impose. */
const SUBAGENT_LIMITS = ["tools", "disallowedTools", "maxTurns", "skills"] as const;

/** The name that Codex takes for its own setting, among those of the sub-agents. */
const RESERVED_SUBAGENT_NAME = "enabled";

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
  const subagentSetting = findSubagentSetting(subagents);
  let setting: string | undefined;
  if (provider !== AgentProvider.codex) {
    setting = undefined;
  } else if (settings.permissions === Permissions.readOnly) {
    setting = `permissions: ${Permissions.readOnly}`;
  } else if (userOnlySkill !== undefined) {
    // Codex would offer it to the model all the same.
    setting = `disable-model-invocation of the skill ${userOnlySkill}`;
  } else {
    setting = subagentSetting;
  }
  return setting;
}

/** The first setting of a sub-agent that Codex would lose, with its sub-agent; undefined without any. */
function findSubagentSetting(subagents: readonly Subagent[]): string | undefined {
  let setting: string | undefined;
  for (const subagent of subagents) {
    const limit = SUBAGENT_LIMITS.find((name) => subagent[name] !== undefined);
    if (setting === undefined && subagent.name === RESERVED_SUBAGENT_NAME) {
      setting = `a sub-agent named ${RESERVED_SUBAGENT_NAME}`;
    } else if (setting === undefined && limit !== undefined) {
      setting = `${limit} of the sub-agent ${subagent.name}`;
    }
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
