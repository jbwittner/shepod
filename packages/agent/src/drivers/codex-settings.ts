import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { log } from "@jbwittner/shepod-common";

import { CODEX_FOLDER, CODEX_FOLDER_MODE } from "../config/credentials.ts";
import type { DriverRules } from "../turns/agent-driver.ts";

/** Permissions of the files that Shepod writes: they hold nothing secret but concern the agent only. */
const OWN_FILE_MODE = 0o600;

/** Codex's configuration, which belongs to Shepod. */
const CONFIG_FILE = "config.toml";

/** The instructions that Codex follows in every conversation, and the file that hides them. */
const INSTRUCTIONS_FILE = "AGENTS.md";
const OVERRIDE_FILE = "AGENTS.override.md";

/** Added to the name of a file while it is written, before it takes the place of the former one. */
const NEW_SUFFIX = ".shepod-new";

/**
 * Variables that Codex reads when it starts, and prefers to those of its process: a proxy, for example.
 * Shepod never writes this file. Codex 0.179.0 reads no other one, in its home or its working folder.
 */
const VARIABLES_FILE = ".env";

/** Added to the name of a file that Shepod sets aside; a number follows when that name is taken. */
const FORMER_SUFFIX = ".before-shepod";

/** The number of the second file kept under the same name; the first one has none. */
const SECOND_FORMER_FILE = 2;

/** First line of the configuration that Shepod writes, by which it knows its own file: never changed. */
const CONFIG_HEADER = "# Written by Shepod at each start.";

/** The same for the instructions: Codex gives this line to the model with the rest. */
const INSTRUCTIONS_HEADER = "<!-- Written by Shepod: the SOUL.md of the profile. -->";

/** The settings of the login, by name, as TOML values: `codex login` reads them in the file only. */
const LOGIN_SETTINGS: Record<string, string> = {
  cli_auth_credentials_store: '"file"',
  forced_login_method: '"chatgpt"',
};

/**
 * Where Codex sends its requests to the model with a ChatGPT login, as a TOML value: its own default.
 * Given as an argument, it wins over a line that a command adds to the configuration.
 */
const MODEL_ADDRESS = '"https://chatgpt.com/backend-api/codex"';

/** The settings of every start of Codex, by name, as TOML values. */
const FORCED_SETTINGS: Record<string, string> = {
  ...LOGIN_SETTINGS,
  model_provider: '"openai"',
  chatgpt_base_url: '"https://chatgpt.com/backend-api"',
  openai_base_url: MODEL_ADDRESS,
  notify: "[]",
  "agents.enabled": "false",
  "features.goals": "false",
  "features.apps": "false",
  "features.plugins": "false",
  "features.image_generation": "false",
  "features.skill_mcp_dependency_install": "false",
  "skills.bundled.enabled": "false",
  "features.omit_skill_descriptions": "false",
  // So that a thread left by the driver is unloaded at once, then loaded with its new settings.
  thread_unload_delay_secs: "0",
};

/** The command of Codex that serves a client on its standard input and output. */
const APP_SERVER_COMMAND = "app-server";

/** The option of Codex that gives one setting, which wins over every configuration file. */
const SETTING_OPTION = "-c";

/**
 * Starts of the names that are not passed on: they could change the account, send the requests or
 * the tokens elsewhere, or show another program's secrets to the commands.
 */
const REMOVED_PREFIXES = ["CODEX_", "OPENAI_", "ANTHROPIC_", "SHEPOD_", "CLAUDE_CODE_"];

/**
 * The files of Codex's settings for the whole machine. They can send the tokens elsewhere: the first
 * one with a setting that is not forced, the second one even against `-c`.
 */
const MACHINE_FILES = ["config.toml", "managed_config.toml", "requirements.toml"];

/** The error code of the system for a file or a folder that is not there. */
const NOT_FOUND = "ENOENT";

/** The error codes of the system when no more file can be opened: they say nothing of the folder. */
const TOO_MANY_FILES = ["EMFILE", "ENFILE"];

/** The refusal to start Codex on a machine that has settings for it, or may have some. */
export class CodexMachineSettingsError extends Error {
  /** Names the folder only: neither its files nor what they hold. */
  constructor(folder: string) {
    super(`Codex is not started while ${folder} holds settings for the whole machine`);
    this.name = "CodexMachineSettingsError";
  }
}

/**
 * Throws a CodexMachineSettingsError when this folder holds settings of Codex for the whole machine,
 * or cannot be read; the system's error when no file can be opened. A missing folder holds none.
 */
export function refuseMachineSettings(folder: string): void {
  let mayHoldSettings: boolean;
  try {
    mayHoldSettings = readdirSync(folder).some((name) => MACHINE_FILES.includes(name));
  } catch (error: unknown) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== undefined && TOO_MANY_FILES.includes(code)) {
      throw error;
    }
    mayHoldSettings = code !== NOT_FOUND;
  }
  if (mayHoldSettings) {
    throw new CodexMachineSettingsError(folder);
  }
}

/** The environment of Codex's process: this one, with this home and without what could divert Codex. */
export function codexEnvironment(environment: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const kept: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(environment)) {
    const isRemoved = REMOVED_PREFIXES.some((prefix) => name.startsWith(prefix));
    if (!isRemoved) {
      kept[name] = value;
    }
  }
  kept.HOME = home;
  return kept;
}

/**
 * The arguments that start app-server with the forced settings. Those given, as TOML values by name,
 * come after them and win: only the check with the real Codex gives some.
 */
export function codexArguments(settings: Record<string, string> = {}): string[] {
  const options = [...Object.entries(FORCED_SETTINGS), ...Object.entries(settings)];
  return [
    APP_SERVER_COMMAND,
    ...options.flatMap(([name, value]) => [SETTING_OPTION, `${name}=${value}`]),
  ];
}

/**
 * Leaves in Codex's folder no setting but those of the login, before a start of Codex: its `.env` is
 * renamed, never lost, and its configuration restored. Throws when the disk refuses it.
 */
export function writeCodexConfig(home: string): void {
  const folder = join(home, CODEX_FOLDER);
  if (isPresent(join(folder, VARIABLES_FILE))) {
    setAside(folder, VARIABLES_FILE);
  }
  restoreCodexConfig(home);
}

/**
 * Gives Codex's configuration its content again, unless nothing changed: Codex reads it at each thread
 * too. One that Shepod did not write is renamed, never lost. Throws when the disk refuses it.
 */
export function restoreCodexConfig(home: string): void {
  const settings = Object.entries(LOGIN_SETTINGS).map(([name, value]) => `${name} = ${value}\n`);
  restoreFile(join(home, CODEX_FOLDER), CONFIG_FILE, CONFIG_HEADER, settings.join(""));
}

/**
 * Has Codex follow the SOUL.md of the profile, and no other instructions: those that Shepod did not
 * write are renamed, never lost. Without a profile, they stay. Throws when the disk refuses it.
 */
export function restoreCodexInstructions(
  home: string,
  profile: Pick<DriverRules, "soul"> | undefined,
): void {
  const folder = join(home, CODEX_FOLDER);
  const file = join(folder, INSTRUCTIONS_FILE);
  if (profile !== undefined && isPresent(join(folder, OVERRIDE_FILE))) {
    setAside(folder, OVERRIDE_FILE);
  }
  if (profile?.soul !== undefined) {
    restoreFile(folder, INSTRUCTIONS_FILE, INSTRUCTIONS_HEADER, profile.soul);
  } else if (readOwnFile(file, INSTRUCTIONS_HEADER) !== undefined) {
    rmSync(file);
  } else if (profile !== undefined && isPresent(file)) {
    setAside(folder, INSTRUCTIONS_FILE);
  }
}

/**
 * Gives this file its content again after its header, unless nothing changed. One without this header
 * is not Shepod's: it is renamed.
 */
function restoreFile(folder: string, name: string, header: string, body: string): void {
  const file = join(folder, name);
  const content = `${header}\n${body}`;
  const present = readOwnFile(file, header);
  if (present !== content) {
    mkdirSync(folder, { recursive: true, mode: CODEX_FOLDER_MODE });
    if (present === undefined && isPresent(file)) {
      setAside(folder, name);
    }
    const newFile = join(folder, `${name}${NEW_SUFFIX}`);
    // Written apart, then renamed: Codex never reads half of it. "wx" refuses whatever a command puts
    // there meanwhile: a link would have another file written.
    rmSync(newFile, { recursive: true, force: true });
    writeFileSync(newFile, content, { mode: OWN_FILE_MODE, flag: "wx" });
    renameSync(newFile, file);
  }
}

/** Renames this file of Codex's folder, or the link itself, to a name that nothing has yet. */
function setAside(folder: string, name: string): void {
  let formerName = `${name}${FORMER_SUFFIX}`;
  for (let number = SECOND_FORMER_FILE; isPresent(join(folder, formerName)); number += 1) {
    formerName = `${name}${FORMER_SUFFIX}.${number}`;
  }
  renameSync(join(folder, name), join(folder, formerName));
  log("warn", "a file of the codex folder was set aside", { file: name, renamedTo: formerName });
}

/** Tells whether something has this name, even a link that leads nowhere. */
function isPresent(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

/** What a file with this header holds; undefined for any other: a link, a folder, one that cannot be read. */
function readOwnFile(path: string, header: string): string | undefined {
  let ownContent: string | undefined;
  try {
    if (lstatSync(path).isFile()) {
      const content = readFileSync(path, "utf8");
      if (content.startsWith(`${header}\n`)) {
        ownContent = content;
      }
    }
  } catch {
    // Not there, or not readable: somebody else's.
  }
  return ownContent;
}
