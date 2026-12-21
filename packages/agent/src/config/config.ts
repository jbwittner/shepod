import { AgentNameSchema } from "@jbwittner/shepod-agent-protocol";

/** Environment variables the agent reads: names, paths and addresses only, never a secret. */
export const AgentEnv = {
  agentName: "SHEPOD_AGENT_NAME",
  coreUrl: "SHEPOD_CORE_URL",
  secretsDir: "SHEPOD_SECRETS_DIR",
  httpPort: "SHEPOD_HTTP_PORT",
} as const;

/** Address of the core's WebSocket when SHEPOD_CORE_URL is not set: a core on the same machine. */
export const DEFAULT_CORE_URL = "ws://localhost:8081";

/** Secrets folder when SHEPOD_SECRETS_DIR is not set: where Docker and Kubernetes mount them. */
export const DEFAULT_SECRETS_DIR = "/run/secrets";

/** Port of the agent's HTTP API when SHEPOD_HTTP_PORT is not set. */
export const DEFAULT_HTTP_PORT = 8082;

/** Lowest valid TCP port number. */
const MIN_PORT = 1;

/** Highest valid TCP port number. */
const MAX_PORT = 65535;

/** The agent's configuration, read once at startup. */
export type AgentConfig = {
  /** The agent's name, the same as its token file in the core's core_tokens/. */
  agent: string;
  /** Address of the core's WebSocket (port 8081). */
  coreUrl: string;
  /** Folder of the agent's secrets: core_token, later the model and GitHub credentials. */
  secretsDir: string;
  /** Port of the agent's HTTP API: /livez, /readyz, /status. */
  httpPort: number;
};

/** Reads the agent's configuration from the environment; throws on an invalid name or port. */
export function readConfig(env: NodeJS.ProcessEnv): AgentConfig {
  const agent = AgentNameSchema.safeParse(env[AgentEnv.agentName]);
  if (!agent.success) {
    const rule = "a DNS label (lowercase letters, digits and dashes)";
    throw new Error(`${AgentEnv.agentName} must be set to ${rule}`);
  }
  const config: AgentConfig = {
    agent: agent.data,
    coreUrl: readText(env, AgentEnv.coreUrl) ?? DEFAULT_CORE_URL,
    secretsDir: readText(env, AgentEnv.secretsDir) ?? DEFAULT_SECRETS_DIR,
    httpPort: readPort(env, AgentEnv.httpPort, DEFAULT_HTTP_PORT),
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
      throw new Error(`invalid ${name}: ${text}`);
    }
    port = parsed;
  }
  return port;
}
