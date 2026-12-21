/** Environment variables of the core's configuration: ports and paths; its secrets are in secrets.ts. */
export const CoreEnv = {
  httpPort: "SHEPOD_HTTP_PORT",
  agentPort: "SHEPOD_AGENT_PORT",
  staticDir: "SHEPOD_STATIC_DIR",
} as const;

/** Port of the front end and the API when SHEPOD_HTTP_PORT is not set. */
export const DEFAULT_HTTP_PORT = 8080;

/** Port of the agents' WebSocket when SHEPOD_AGENT_PORT is not set. */
export const DEFAULT_AGENT_PORT = 8081;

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
  /** Folder of the built front end; when absent, the core serves the API only. */
  staticDir: string | undefined;
};

/** Reads the core's configuration from the environment; throws when a port is invalid. */
export function readConfig(env: NodeJS.ProcessEnv): CoreConfig {
  const config: CoreConfig = {
    httpPort: readPort(env, CoreEnv.httpPort, DEFAULT_HTTP_PORT),
    agentPort: readPort(env, CoreEnv.agentPort, DEFAULT_AGENT_PORT),
    staticDir: readText(env, CoreEnv.staticDir),
  };
  return config;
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
