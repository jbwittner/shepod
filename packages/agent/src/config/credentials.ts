import { existsSync } from "node:fs";
import { join } from "node:path";

import { AgentProvider, type AgentProviderValue } from "@jbwittner/shepod-common";

import { AgentSecretEnv, type AgentSecrets } from "./secrets.ts";

/** Where Codex keeps its login, in the home folder. */
const CODEX_LOGIN_FILE = ".codex/auth.json";

/**
 * Lists what to remove from this agent: another provider's credentials, which its commands could read.
 * The disk is looked at on each call, and the login only tested for existence, never read.
 */
export function listForeignCredentials(
  provider: AgentProviderValue,
  secrets: AgentSecrets,
  home: string,
): string[] {
  const foreign: string[] = [];

  // Whatever the provider: none of them uses this key.
  if (secrets.openaiKey !== undefined) {
    foreign.push(`variable ${AgentSecretEnv.openaiKey} to remove: another provider's credential`);
  }

  const hasCodexLogin = existsSync(join(home, CODEX_LOGIN_FILE));
  if (provider !== AgentProvider.codex && hasCodexLogin) {
    foreign.push(`file ~/${CODEX_LOGIN_FILE} to remove: a Codex login`);
  }

  return foreign;
}
