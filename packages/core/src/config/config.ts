import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Environment variables the core reads: names, paths and ports only, never a secret. */
export const CoreEnv = {
  httpPort: "SHEPOD_HTTP_PORT",
  agentPort: "SHEPOD_AGENT_PORT",
  secretsDir: "SHEPOD_SECRETS_DIR",
  staticDir: "SHEPOD_STATIC_DIR",
} as const;

/** Port of the front end and the API when SHEPOD_HTTP_PORT is not set. */
export const DEFAULT_HTTP_PORT = 8080;

/** Port of the agents' WebSocket when SHEPOD_AGENT_PORT is not set. */
export const DEFAULT_AGENT_PORT = 8081;

/** Secrets folder when SHEPOD_SECRETS_DIR is not set: where Docker and Kubernetes mount them. */
export const DEFAULT_SECRETS_DIR = "/run/secrets";

/** Folder of the secrets that holds one token file per agent. */
export const CORE_TOKENS_DIR_NAME = "core_tokens";

/** Secret file that holds the Postgres connection URL, with its password. */
export const DATABASE_URL_FILE_NAME = "database_url";

/** URL schemes of a Postgres connection, as URL.protocol gives them. */
const POSTGRES_SCHEMES = ["postgres:", "postgresql:"];

/** Lowest valid TCP port number. */
const MIN_PORT = 1;

/** Highest valid TCP port number. */
const MAX_PORT = 65535;

/** The core's configuration, read once at startup. */
export type CoreConfig = {
  /** Port of the front end: API, built front end, /livez, /readyz. */
  httpPort: number;
  /** Port of the agents: WebSocket only. */
  agentPort: number;
  /** Folder of the secrets: core_tokens/<agent>, database_url, later front_token. */
  secretsDir: string;
  /** Folder of the built front end; when absent, the core serves the API only. */
  staticDir: string | undefined;
};

/** Reads the core's configuration from the environment; throws when a port is invalid. */
export function readConfig(env: NodeJS.ProcessEnv): CoreConfig {
  const config: CoreConfig = {
    httpPort: readPort(env, CoreEnv.httpPort, DEFAULT_HTTP_PORT),
    agentPort: readPort(env, CoreEnv.agentPort, DEFAULT_AGENT_PORT),
    secretsDir: readText(env, CoreEnv.secretsDir) ?? DEFAULT_SECRETS_DIR,
    staticDir: readText(env, CoreEnv.staticDir),
  };
  return config;
}

/** The secret file that holds the Postgres connection URL. */
export function databaseUrlFile(config: CoreConfig): string {
  return join(config.secretsDir, DATABASE_URL_FILE_NAME);
}

/**
 * The Postgres URL of this secret file, read once at startup. Throws when the file is missing or
 * empty, or holds no postgres URL: a configuration error. The message never quotes the URL.
 */
export function readDatabaseUrl(file: string): string {
  let text = "";
  try {
    text = readFileSync(file, "utf8").trim();
  } catch {
    throw new Error(`${DATABASE_URL_FILE_NAME}: no readable file at ${file}`);
  }
  if (text === "") {
    throw new Error(`${DATABASE_URL_FILE_NAME}: the file ${file} is empty`);
  }
  if (!URL.canParse(text)) {
    throw new Error(`${DATABASE_URL_FILE_NAME}: the file ${file} holds no URL`);
  }
  const isPostgres = POSTGRES_SCHEMES.includes(new URL(text).protocol);
  if (!isPostgres) {
    throw new Error(
      `${DATABASE_URL_FILE_NAME}: the URL must start with postgres:// or postgresql://`,
    );
  }
  return text;
}

/** The folder that holds one token file per agent. */
export function coreTokensDir(config: CoreConfig): string {
  return join(config.secretsDir, CORE_TOKENS_DIR_NAME);
}

/** The value of an environment variable; undefined when it is missing or empty. */
function readText(env: NodeJS.ProcessEnv, name: string): string | undefined {
  let value: string | undefined;
  const raw = env[name];
  if (raw !== undefined && raw !== "") {
    value = raw;
  }
  return value;
}

/** A port read from the environment; the fallback when not set, an error when not a valid port. */
function readPort(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  let port = fallback;
  const text = readText(env, name);
  if (text !== undefined) {
    const parsed = Number(text);
    const isValidPort = Number.isInteger(parsed) && parsed >= MIN_PORT && parsed <= MAX_PORT;
    if (!isValidPort) {
      throw new Error(`invalid port: ${text}`);
    }
    port = parsed;
  }
  return port;
}
