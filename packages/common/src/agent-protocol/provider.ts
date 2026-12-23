import { z } from "zod";

/** Whose agent runs the turns. */
export const AgentProvider = { claudeCode: "claude-code", codex: "codex" } as const;

export type AgentProviderValue = (typeof AgentProvider)[keyof typeof AgentProvider];

/** A provider, as an agent announces it. */
export const AgentProviderSchema = z.enum(AgentProvider);

/** The variables by which an agent is given its provider and its default model. */
export const AgentProviderEnv = { provider: "SHEPOD_PROVIDER", model: "SHEPOD_MODEL" } as const;

/** The full name of a model of each provider, which holds its version: an alias would change by itself. */
const FULL_MODEL_NAME_PATTERNS: Record<AgentProviderValue, RegExp> = {
  [AgentProvider.claudeCode]: /^claude-(?![a-z0-9-]*latest)[a-z0-9-]*[0-9][a-z0-9-]*(\[1m\])?$/,
  [AgentProvider.codex]: /^gpt-[0-9][a-z0-9.-]*$/,
};

/** How the names of the models of each provider start. */
const MODEL_NAME_PREFIXES: Record<AgentProviderValue, string> = {
  [AgentProvider.claudeCode]: "claude-",
  [AgentProvider.codex]: "gpt-",
};

/** True when this is the full name of a model of this provider; false for an alias. */
export function isModelOf(provider: AgentProviderValue, model: string): boolean {
  return FULL_MODEL_NAME_PATTERNS[provider].test(model);
}

/** True when the name starts like the models of another provider; false for an alias. */
export function isModelOfAnother(provider: AgentProviderValue, model: string): boolean {
  const others = Object.values(AgentProvider).filter((other) => other !== provider);
  return others.some((other) => model.startsWith(MODEL_NAME_PREFIXES[other]));
}
