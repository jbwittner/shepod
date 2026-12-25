import { realpathSync } from "node:fs";
import { join } from "node:path";

import { AgentProvider, type AgentProviderValue } from "@jbwittner/shepod-common";

import { AgentEnv } from "./config.ts";
import { AgentSecretEnv, type AgentSecrets } from "./secrets.ts";

/** The folder of Codex in the home folder, when CODEX_HOME names no other. */
export const CODEX_FOLDER = ".codex";

/** Permissions of that folder when Shepod creates it: the login that it holds is the agent's only. */
export const CODEX_FOLDER_MODE = 0o700;

/** The file of Codex's login, in its folder. */
export const CODEX_LOGIN_FILE = "auth.json";

/** The folder of Claude Code in the home folder. */
const CLAUDE_FOLDER = ".claude";

/** The file of Claude Code's login, in its folder. */
const CLAUDE_LOGIN_FILE = ".credentials.json";

/**
 * Lists what to remove from this agent: another provider's credentials, which its commands could read.
 * The disk is looked at on each call, and a login only tested for existence, never read.
 */
export function listForeignCredentials(
  provider: AgentProviderValue,
  secrets: AgentSecrets,
  home: string,
  codexHome: string | undefined,
): string[] {
  const foreign: string[] = [];

  // Whatever the provider: none of them uses this key.
  if (secrets.openaiKey !== undefined) {
    foreign.push(`variable ${AgentSecretEnv.openaiKey} to remove: another provider's credential`);
  }

  if (provider === AgentProvider.codex) {
    if (secrets.claudeToken !== undefined) {
      foreign.push(
        `variable ${AgentSecretEnv.claudeToken} to remove: another provider's credential`,
      );
    }
    if (findFile(join(home, CLAUDE_FOLDER, CLAUDE_LOGIN_FILE)) !== undefined) {
      foreign.push(`file ~/${CLAUDE_FOLDER}/${CLAUDE_LOGIN_FILE} to remove: a Claude Code login`);
    }
  } else {
    const homeLogin = findFile(join(home, CODEX_FOLDER, CODEX_LOGIN_FILE));
    if (homeLogin !== undefined) {
      foreign.push(`file ~/${CODEX_FOLDER}/${CODEX_LOGIN_FILE} to remove: a Codex login`);
    }
    if (codexHome !== undefined) {
      const otherLogin = findFile(join(codexHome, CODEX_LOGIN_FILE));
      const isAnotherFile = otherLogin !== undefined && otherLogin !== homeLogin;
      if (isAnotherFile) {
        // Without the path, which may be longer than the contract allows.
        foreign.push(`file $${AgentEnv.codexHome}/${CODEX_LOGIN_FILE} to remove: a Codex login`);
      }
    }
  }

  return foreign;
}

/** The real path of this file, the same through any link; undefined when it does not exist. */
function findFile(path: string): string | undefined {
  let realPath: string | undefined;
  try {
    realPath = realpathSync(path);
  } catch {
    // Missing, or in a folder that the agent cannot open.
  }
  return realPath;
}
