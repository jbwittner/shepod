import { isIP } from "node:net";

import { BRANCH_MAX_LENGTH, REPOSITORY_URL_MAX_LENGTH } from "@jbwittner/shepod-common";

/** Environment variables of the core's configuration: addresses, ports and paths; its secrets are in secrets.ts. */
export const CoreEnv = {
  httpAddress: "SHEPOD_HTTP_ADDRESS",
  httpPort: "SHEPOD_HTTP_PORT",
  agentAddress: "SHEPOD_AGENT_ADDRESS",
  agentPort: "SHEPOD_AGENT_PORT",
  staticDir: "SHEPOD_STATIC_DIR",
  coreTokensFile: "SHEPOD_CORE_TOKENS_FILE",
  repositoryUrl: "SHEPOD_CONFIG_REPOSITORY_URL",
  repositoryBranch: "SHEPOD_CONFIG_REPOSITORY_BRANCH",
} as const;

/** Port of the front end and the API when SHEPOD_HTTP_PORT is not set. */
export const DEFAULT_HTTP_PORT = 8080;

/** Port of the agents' WebSocket when SHEPOD_AGENT_PORT is not set. */
export const DEFAULT_AGENT_PORT = 8081;

/** What isIP answers for a text that is no IP address. */
const NOT_AN_IP = 0;

/** Lowest valid TCP port number. */
const MIN_PORT = 1;

/** Highest valid TCP port number. */
const MAX_PORT = 65535;

/** The branch to follow when SHEPOD_CONFIG_REPOSITORY_BRANCH is not set. */
export const DEFAULT_REPOSITORY_BRANCH = "main";

/** The only scheme of the configuration repository, as URL.protocol gives it. */
const REPOSITORY_SCHEME = "https:";

/** What Git forbids in the name of a branch, or reads as something else. */
const FORBIDDEN_IN_BRANCH = /^[-/.]|\/$|\/[/.]|\.\.|\.$|\.lock(\/|$)|@\{|[\s~^:?*[\\\p{Cc}]/u;

/** The repository that holds the agents' profiles and skills. */
export type RepositoryConfig = { url: string; branch: string };

/** The core's configuration, read once at startup. */
export type CoreConfig = {
  /** The only address of this machine that serves the front end; when absent, every one does. */
  httpAddress: string | undefined;
  /** Port of the front end: API, built front end, /livez, /readyz. */
  httpPort: number;
  /** The only address of this machine that takes the agents' connections; when absent, every one does. */
  agentAddress: string | undefined;
  /** Port of the agents: WebSocket only. */
  agentPort: number;
  /** Folder of the built front end; when absent, the core serves the API only. */
  staticDir: string | undefined;
  /** File of the agents' tokens, read again when an agent connects; when absent, they come from a variable. */
  coreTokensFile: string | undefined;
  /** Where the agents' configuration comes from; when absent, every agent has the default settings. */
  configurationRepository: RepositoryConfig | undefined;
};

/** Reads the core's configuration from the environment; throws when a value is invalid. */
export function readConfig(env: NodeJS.ProcessEnv): CoreConfig {
  const config: CoreConfig = {
    httpAddress: readAddress(env, CoreEnv.httpAddress),
    httpPort: readPort(env, CoreEnv.httpPort, DEFAULT_HTTP_PORT),
    agentAddress: readAddress(env, CoreEnv.agentAddress),
    agentPort: readPort(env, CoreEnv.agentPort, DEFAULT_AGENT_PORT),
    staticDir: readText(env, CoreEnv.staticDir),
    coreTokensFile: readText(env, CoreEnv.coreTokensFile),
    configurationRepository: readRepository(env),
  };
  return config;
}

/**
 * The repository to follow; undefined without an address. The errors never quote the address, which
 * could hold a token by mistake.
 */
function readRepository(env: NodeJS.ProcessEnv): RepositoryConfig | undefined {
  let repository: RepositoryConfig | undefined;
  const url = readText(env, CoreEnv.repositoryUrl);
  const branch = readText(env, CoreEnv.repositoryBranch);
  if (url !== undefined) {
    if (!isRepositoryUrl(url)) {
      throw new Error(
        `${CoreEnv.repositoryUrl} must be an https:// address without credentials nor parameters`,
      );
    }
    repository = { url, branch: branch ?? DEFAULT_REPOSITORY_BRANCH };
    const isBranchName =
      repository.branch.length <= BRANCH_MAX_LENGTH && !FORBIDDEN_IN_BRANCH.test(repository.branch);
    if (!isBranchName) {
      throw new Error(`${CoreEnv.repositoryBranch} holds no name of a branch`);
    }
  } else if (branch !== undefined) {
    throw new Error(`${CoreEnv.repositoryBranch} needs ${CoreEnv.repositoryUrl}`);
  }
  return repository;
}

/** Whether this is an https address, with nothing in it that could be a secret. */
function isRepositoryUrl(text: string): boolean {
  let isAccepted = false;
  if (URL.canParse(text) && text.length <= REPOSITORY_URL_MAX_LENGTH) {
    const url = new URL(text);
    const hasExtras = [url.username, url.password, url.search, url.hash].some(
      (part) => part !== "",
    );
    isAccepted = url.protocol === REPOSITORY_SCHEME && !hasExtras;
  }
  return isAccepted;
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

/** An IP address read from the environment; undefined when not set, an error for a name or anything else. */
function readAddress(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const address = readText(env, name);
  if (address !== undefined && isIP(address) === NOT_AN_IP) {
    throw new Error(`${name} must be an IP address`);
  }
  return address;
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
