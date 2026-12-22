import { accessSync, constants } from "node:fs";

import { AgentSecretEnv, type AgentSecrets } from "./secrets.ts";

/**
 * Lists by name what this agent misses to work, for /readyz and /status; empty when ready.
 * The home folder is checked on each call, so that a volume mounted after startup is picked up.
 */
export function listMissingRequirements(secrets: AgentSecrets, home: string): string[] {
  const missing: string[] = [];

  // Without its token, the agent can neither connect to the core nor check calls to /status.
  if (secrets.coreToken === undefined) {
    missing.push(`variable ${AgentSecretEnv.coreToken}`);
  }

  // Without this one, Claude refuses every turn.
  if (secrets.claudeToken === undefined) {
    missing.push(`variable ${AgentSecretEnv.claudeToken}`);
  }

  // The home folder is the agent's disk: worktrees and SDK sessions are written there.
  try {
    accessSync(home, constants.W_OK);
  } catch {
    missing.push(`writable home ${home}`);
  }

  return missing;
}
