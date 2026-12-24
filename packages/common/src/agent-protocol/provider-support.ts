import { Permissions, type TurnConfiguration } from "./profile.ts";
import { AgentProvider, type AgentProviderValue } from "./provider.ts";

/** What a configuration imposes on a turn. */
export type ProviderSettings = Pick<TurnConfiguration, "settings" | "soul" | "subagents" | "files">;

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
  const { settings, soul, subagents, files } = configuration;
  let setting: string | undefined;
  if (provider !== AgentProvider.codex) {
    setting = undefined;
  } else if (settings.permissions === Permissions.readOnly) {
    setting = `permissions: ${Permissions.readOnly}`;
  } else if (settings.maxTurns !== undefined) {
    setting = "maxTurns";
  } else if (soul !== undefined) {
    setting = "SOUL.md";
  } else if (files.length > 0) {
    setting = "the skills";
  } else if (subagents.length > 0) {
    setting = "the sub-agents";
  }
  return setting;
}
