import { accessSync, constants } from "node:fs";

import {
  AgentProvider,
  type AgentProviderValue,
  QUESTION_TIMEOUT_MAX_SECONDS,
} from "@jbwittner/shepod-common";

import {
  type AgentConfig,
  AgentEnv,
  AVAILABLE_PROVIDERS,
  NO_QUESTION,
  NO_TIME_LIMIT,
  QUESTION_TIMEOUT_MIN_SECONDS,
} from "./config.ts";
import { CODEX_FOLDER, listForeignCredentials } from "./credentials.ts";
import { AgentSecretEnv, type AgentSecrets } from "./secrets.ts";

/** The values accepted for the time of a question, for the user to correct a wrong one. */
const QUESTION_TIMEOUT_RULE = `${QUESTION_TIMEOUT_MIN_SECONDS} to ${QUESTION_TIMEOUT_MAX_SECONDS} seconds, ${NO_QUESTION} or ${NO_TIME_LIMIT}`;

/** What the address of the core must be. */
const CORE_URL_RULE = "a WebSocket address, such as ws://core:8081";

/** The values accepted for the provider. */
const PROVIDER_RULE = `must be ${AVAILABLE_PROVIDERS.join(" or ")}`;

/** A model of each provider, by its full name, to show what the default model may be. */
const MODEL_EXAMPLES: Record<AgentProviderValue, string> = {
  [AgentProvider.claudeCode]: "claude-opus-5-6",
  [AgentProvider.codex]: "gpt-6.3-astra",
};

/**
 * Lists what this agent misses to work, or must remove, for /readyz and /status; empty when ready.
 * The disk is checked on each call; driverMissing is what the driver itself found, such as its login.
 */
export function listMissingRequirements(
  config: Pick<
    AgentConfig,
    "coreUrl" | "provider" | "model" | "questionTimeout" | "codexHome" | "claudeConfigDir"
  >,
  secrets: AgentSecrets,
  home: string,
  driverMissing: string[],
): string[] {
  const { coreUrl, provider, model, questionTimeout, codexHome } = config;
  const missing: string[] = [];

  // Without its token, the agent can neither connect to the core nor check calls to /status.
  if (secrets.coreToken === undefined) {
    missing.push(`variable ${AgentSecretEnv.coreToken}`);
  }

  // The core cannot show this one: only /readyz and /status tell it. Without the value, which may
  // hold a password.
  if (coreUrl === undefined) {
    missing.push(`variable ${AgentEnv.coreUrl}: ${CORE_URL_RULE}`);
  }

  // Reported rather than thrown at startup, so that the user reads in the front end what to correct.
  if (provider === undefined) {
    missing.push(`variable ${AgentEnv.provider}: ${PROVIDER_RULE}`);
  }
  if (model === undefined) {
    const example = MODEL_EXAMPLES[provider ?? AgentProvider.claudeCode];
    missing.push(`variable ${AgentEnv.model}: a full name, such as ${example}`);
  }

  // Without a provider, nobody knows which credential is the right one.
  if (provider !== undefined) {
    // Without this one, Claude refuses every turn.
    const lacksClaudeToken =
      provider === AgentProvider.claudeCode && secrets.claudeToken === undefined;
    if (lacksClaudeToken) {
      missing.push(`variable ${AgentSecretEnv.claudeToken}`);
    }
    missing.push(...listForeignCredentials(provider, secrets, home, config));
    // "codex login" would follow it, and the agent would not.
    const divertsLogin = provider === AgentProvider.codex && codexHome !== undefined;
    if (divertsLogin) {
      missing.push(
        `variable ${AgentEnv.codexHome} to remove: the login must stay in ~/${CODEX_FOLDER}`,
      );
    }
  }
  missing.push(...driverMissing);

  if (questionTimeout === undefined) {
    missing.push(`variable ${AgentEnv.questionTimeout}: ${QUESTION_TIMEOUT_RULE}`);
  }

  // The home folder is the agent's disk: worktrees and SDK sessions are written there.
  try {
    accessSync(home, constants.W_OK);
  } catch {
    missing.push(`writable home ${home}`);
  }

  return missing;
}
