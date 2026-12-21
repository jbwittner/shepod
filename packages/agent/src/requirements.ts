import { accessSync, constants } from "node:fs";
import { CORE_TOKEN_FILE } from "./secrets.ts";

/**
 * Lists by name what this agent misses to work, for /readyz and /status; empty when ready.
 * Checked on each call, so that a secret mounted after startup is picked up.
 */
export function listMissingRequirements(
  readToken: () => string | undefined,
  home: string,
): string[] {
  const missing: string[] = [];

  // Without its token, the agent can neither connect to the core nor check calls to /status.
  if (readToken() === undefined) {
    missing.push(`secret ${CORE_TOKEN_FILE}`);
  }

  // The home folder is the agent's disk: worktrees and SDK sessions are written there.
  try {
    accessSync(home, constants.W_OK);
  } catch {
    missing.push(`writable home ${home}`);
  }

  return missing;
}
