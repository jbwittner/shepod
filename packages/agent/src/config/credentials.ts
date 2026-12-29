import { realpathSync } from "node:fs";
import { join } from "node:path";

import { AgentProvider, type AgentProviderValue } from "@jbwittner/shepod-common";

import { type AgentConfig, AgentEnv } from "./config.ts";
import { AgentSecretEnv, type AgentSecrets } from "./secrets.ts";

/** The folder of Codex in the home folder, when CODEX_HOME names no other. */
export const CODEX_FOLDER = ".codex";

/** Permissions of that folder when Shepod creates it: the login that it holds is the agent's only. */
export const CODEX_FOLDER_MODE = 0o700;

/** The file of Codex's login, in its folder. */
export const CODEX_LOGIN_FILE = "auth.json";

/** The folder of Claude Code in the home folder, when CLAUDE_CONFIG_DIR names no other. */
export const CLAUDE_FOLDER = ".claude";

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
  folders: Partial<Pick<AgentConfig, "codexHome" | "claudeConfigDir">>,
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
    const names = findLogins(home, CLAUDE_FOLDER, CLAUDE_LOGIN_FILE, {
      variable: AgentEnv.claudeConfigDir,
      folder: folders.claudeConfigDir,
    });
    foreign.push(...names.map((name) => `file ${name} to remove: a Claude Code login`));
  } else {
    const names = findLogins(home, CODEX_FOLDER, CODEX_LOGIN_FILE, {
      variable: AgentEnv.codexHome,
      folder: folders.codexHome,
    });
    foreign.push(...names.map((name) => `file ${name} to remove: a Codex login`));
  }

  return foreign;
}

/**
 * Names the logins of a provider, for the user to delete them: the one in its folder of the home, and
 * the one in the folder that its variable gives, when it is another file.
 */
function findLogins(
  home: string,
  homeFolder: string,
  fileName: string,
  other: { variable: string; folder: string | undefined },
): string[] {
  const names: string[] = [];
  const homeLogin = findFile(join(home, homeFolder, fileName));
  if (homeLogin !== undefined) {
    names.push(`~/${homeFolder}/${fileName}`);
  }
  if (other.folder !== undefined) {
    const otherLogin = findFile(join(other.folder, fileName));
    const isAnotherFile = otherLogin !== undefined && otherLogin !== homeLogin;
    if (isAnotherFile) {
      // Without the path, which may be longer than the contract allows.
      names.push(`$${other.variable}/${fileName}`);
    }
  }
  return names;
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
