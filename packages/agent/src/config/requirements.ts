import { accessSync, constants } from "node:fs";

import { QUESTION_TIMEOUT_MAX_SECONDS } from "@jbwittner/shepod-common";

import {
  AgentEnv,
  NO_QUESTION,
  NO_TIME_LIMIT,
  QUESTION_TIMEOUT_MIN_SECONDS,
  type QuestionTimeout,
} from "./config.ts";
import { AgentSecretEnv, type AgentSecrets } from "./secrets.ts";

/** The values accepted for the time of a question, for the user to correct a wrong one. */
const QUESTION_TIMEOUT_RULE = `${QUESTION_TIMEOUT_MIN_SECONDS} to ${QUESTION_TIMEOUT_MAX_SECONDS} seconds, ${NO_QUESTION} or ${NO_TIME_LIMIT}`;

/**
 * Lists by name what this agent misses to work, for /readyz and /status; empty when ready.
 * The home folder is checked on each call, so that a volume mounted after startup is picked up.
 */
export function listMissingRequirements(
  secrets: AgentSecrets,
  home: string,
  questionTimeout: QuestionTimeout | undefined,
): string[] {
  const missing: string[] = [];

  // Without its token, the agent can neither connect to the core nor check calls to /status.
  if (secrets.coreToken === undefined) {
    missing.push(`variable ${AgentSecretEnv.coreToken}`);
  }

  // Without this one, Claude refuses every turn.
  if (secrets.claudeToken === undefined) {
    missing.push(`variable ${AgentSecretEnv.claudeToken}`);
  }

  // Reported rather than thrown at startup, so that the user reads in the front end what to correct.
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
