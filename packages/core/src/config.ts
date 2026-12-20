import { join } from "node:path";

export type CoreConfig = {
  /** Port of the front end: API, built front end, /livez, /readyz. */
  httpPort: number;
  /** Port of the agents: WebSocket only. */
  agentPort: number;
  /** Folder of the secrets: core_tokens/<agent>, and later database_url and front_token. */
  secretsDir: string;
  /** Folder of the built front end; when absent, the core serves the API only. */
  staticDir: string | undefined;
};

/** Reads the configuration from the environment: names, paths and ports only, never a secret. */
export function readConfig(env: NodeJS.ProcessEnv): CoreConfig {
  const secretsDir = env.SHEPOD_SECRETS_DIR ?? "/run/secrets";
  return {
    httpPort: port(env.SHEPOD_HTTP_PORT, 8080),
    agentPort: port(env.SHEPOD_AGENT_PORT, 8081),
    secretsDir,
    staticDir: env.SHEPOD_STATIC_DIR || undefined,
  };
}

export function coreTokensDir(config: CoreConfig): string {
  return join(config.secretsDir, "core_tokens");
}

function port(value: string | undefined, fallback: number): number {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`invalid port: ${value}`);
  return n;
}
