import { readFileSync } from "node:fs";

import { AGENT_LIST_MAX, AgentNameSchema, LOGIN_TOKEN_MAX_LENGTH } from "@jbwittner/shepod-common";

import { errorCode } from "../database/error-code.ts";
import { CoreEnv } from "./config.ts";

/** Environment variables that hold the core's secrets; main.ts removes them once read. */
export const CoreSecretEnv = {
  databaseUrl: "SHEPOD_DATABASE_URL",
  coreTokens: "SHEPOD_CORE_TOKENS",
  frontToken: "SHEPOD_FRONT_TOKEN",
  repositoryToken: "SHEPOD_CONFIG_REPOSITORY_TOKEN",
} as const;

/** Shortest front token the core accepts: shorter ones are too easy to guess. */
export const FRONT_TOKEN_MIN_LENGTH = 16;

/**
 * Shortest core token of an agent. Below the front token's, so that the installations whose tokens were
 * written by hand still start; init-secrets.sh makes much longer ones.
 */
export const CORE_TOKEN_MIN_LENGTH = 12;

/** URL schemes of a Postgres connection, as URL.protocol gives them. */
const POSTGRES_SCHEMES = ["postgres:", "postgresql:"];

/** What separates the entries of the agents' tokens: commas, spaces or line breaks. */
const TOKEN_ENTRY_SEPARATOR = /[\s,]+/;

/** A token that fits in an HTTP header. */
const TOKEN_PATTERN = /^\S+$/;

/** What separates an agent's name from its token in an entry. */
const NAME_TOKEN_SEPARATOR = "=";

/**
 * The Postgres URL of SHEPOD_DATABASE_URL, read once at startup. Throws when it is missing, blank
 * or not a postgres URL: a configuration error, whose message never quotes the value.
 */
export function readDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const name = CoreSecretEnv.databaseUrl;
  const text = env[name]?.trim() ?? "";
  if (text === "") {
    throw new Error(`${name} must be set to the Postgres connection URL`);
  }
  if (!URL.canParse(text)) {
    throw new Error(`${name} holds no URL`);
  }
  const isPostgres = POSTGRES_SCHEMES.includes(new URL(text).protocol);
  if (!isPostgres) {
    throw new Error(`${name}: the URL must start with postgres:// or postgresql://`);
  }
  return text;
}

/**
 * The token of SHEPOD_FRONT_TOKEN, which signs the front end in, read once at startup. Throws when it is
 * missing, blank, too short or too long: the core never runs without a sign-in, and never quotes the value.
 */
export function readFrontToken(env: NodeJS.ProcessEnv): string {
  const name = CoreSecretEnv.frontToken;
  const token = env[name]?.trim() ?? "";
  if (token === "") {
    throw new Error(`${name} must be set to the token that signs the front end in`);
  }
  if (token.length < FRONT_TOKEN_MIN_LENGTH) {
    throw new Error(`${name} must hold at least ${FRONT_TOKEN_MIN_LENGTH} characters`);
  }
  if (token.length > LOGIN_TOKEN_MAX_LENGTH) {
    throw new Error(`${name} must hold at most ${LOGIN_TOKEN_MAX_LENGTH} characters`);
  }
  return token;
}

/**
 * The token that reads the configuration repository, from SHEPOD_CONFIG_REPOSITORY_TOKEN; undefined when it
 * is blank. Throws without a repository, or when it cannot be sent in a header, and never quotes the value.
 */
export function readRepositoryToken(env: NodeJS.ProcessEnv): string | undefined {
  const name = CoreSecretEnv.repositoryToken;
  let token: string | undefined = env[name]?.trim() ?? "";
  if (token === "") {
    token = undefined;
  } else if ((env[CoreEnv.repositoryUrl] ?? "") === "") {
    throw new Error(`${name} needs ${CoreEnv.repositoryUrl}`);
  } else if (!TOKEN_PATTERN.test(token)) {
    throw new Error(`${name} must hold no space nor line break`);
  }
  return token;
}

/**
 * The token of each agent, from SHEPOD_CORE_TOKENS or the file of SHEPOD_CORE_TOKENS_FILE, read on each call;
 * empty when neither is set. Throws when both are, or on invalid content, which the message never quotes.
 */
export function readCoreTokens(env: NodeJS.ProcessEnv): Map<string, string> {
  let name: string = CoreSecretEnv.coreTokens;
  let text = env[name] ?? "";
  const file = env[CoreEnv.coreTokensFile] ?? "";
  if (file !== "") {
    if (text !== "") {
      throw new Error(`set either ${name} or ${CoreEnv.coreTokensFile}, not both`);
    }
    name = CoreEnv.coreTokensFile;
    text = readTokensFile(file);
  }
  return parseCoreTokens(name, text);
}

/** The content of the file of SHEPOD_CORE_TOKENS_FILE; throws an error that names the variable. */
function readTokensFile(file: string): string {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error: unknown) {
    throw new Error(`${CoreEnv.coreTokensFile}: cannot read the file (${errorCode(error)})`, {
      cause: error,
    });
  }
  return text;
}

/**
 * The `<agent>=<token>` entries of this text, by agent. Throws on a malformed entry, an invalid name, a short
 * token, or a name or token given twice, naming the variable it comes from and the entry's position only.
 */
function parseCoreTokens(name: string, text: string): Map<string, string> {
  const tokens = new Map<string, string>();
  const entries = text.split(TOKEN_ENTRY_SEPARATOR).filter((entry) => entry !== "");
  if (entries.length > AGENT_LIST_MAX) {
    throw new Error(`${name}: more than ${AGENT_LIST_MAX} agents`);
  }
  entries.forEach((entry, index) => {
    const position = index + 1;
    const separatorAt = entry.indexOf(NAME_TOKEN_SEPARATOR);
    const agent = entry.slice(0, separatorAt);
    const token = entry.slice(separatorAt + NAME_TOKEN_SEPARATOR.length);
    const isPair = separatorAt > 0 && token !== "";
    if (!isPair) {
      throw new Error(`${name}: entry ${position} is not <agent>=<token>`);
    }
    if (!AgentNameSchema.safeParse(agent).success) {
      throw new Error(`${name}: entry ${position} has an invalid agent name`);
    }
    if (tokens.has(agent)) {
      throw new Error(`${name}: entry ${position} declares the agent ${agent} again`);
    }
    if (token.length < CORE_TOKEN_MIN_LENGTH) {
      throw new Error(
        `${name}: the token of entry ${position} is under ${CORE_TOKEN_MIN_LENGTH} characters`,
      );
    }
    // The core knows an agent by its token alone: one of the two could never connect.
    if ([...tokens.values()].includes(token)) {
      throw new Error(`${name}: entry ${position} has the token of another agent`);
    }
    tokens.set(agent, token);
  });
  return tokens;
}
