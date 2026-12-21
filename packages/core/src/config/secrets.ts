import { AGENT_LIST_MAX, AgentNameSchema, LOGIN_TOKEN_MAX_LENGTH } from "@jbwittner/shepod-common";

/** Environment variables that hold the core's secrets; main.ts removes them once read. */
export const CoreSecretEnv = {
  databaseUrl: "SHEPOD_DATABASE_URL",
  coreTokens: "SHEPOD_CORE_TOKENS",
  frontToken: "SHEPOD_FRONT_TOKEN",
} as const;

/** Shortest front token the core accepts: shorter ones are too easy to guess. */
export const FRONT_TOKEN_MIN_LENGTH = 16;

/** URL schemes of a Postgres connection, as URL.protocol gives them. */
const POSTGRES_SCHEMES = ["postgres:", "postgresql:"];

/** What separates the entries of SHEPOD_CORE_TOKENS: commas, spaces or line breaks. */
const TOKEN_ENTRY_SEPARATOR = /[\s,]+/;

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
 * The token of each agent from SHEPOD_CORE_TOKENS, as `<agent>=<token>` entries; empty when it is
 * not set. Throws on a malformed entry, an invalid name or a name given twice, naming the entry by position only.
 */
export function readCoreTokens(env: NodeJS.ProcessEnv): Map<string, string> {
  const name = CoreSecretEnv.coreTokens;
  const tokens = new Map<string, string>();
  const entries = (env[name] ?? "").split(TOKEN_ENTRY_SEPARATOR).filter((entry) => entry !== "");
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
    tokens.set(agent, token);
  });
  return tokens;
}
