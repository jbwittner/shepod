import { AgentNameSchema } from "@shepod/agent-protocol";

export type AgentConfig = {
  /** The agent's name, the same as its token file in the core's core_tokens/. */
  agent: string;
  /** Address of the core's WebSocket (port 8081). */
  coreUrl: string;
  /** Folder of the agent's secrets: core_token, and later the model and GitHub credentials. */
  secretsDir: string;
  /** Port of the agent's HTTP API: /livez, /readyz, /status. */
  httpPort: number;
};

/** Reads the configuration from the environment: names, paths and addresses only, never a secret. */
export function readConfig(env: NodeJS.ProcessEnv): AgentConfig {
  const agent = AgentNameSchema.safeParse(env.SHEPOD_AGENT_NAME);
  if (!agent.success) {
    throw new Error(
      "SHEPOD_AGENT_NAME must be set to a DNS label (lowercase letters, digits and dashes)",
    );
  }
  const httpPort = Number(env.SHEPOD_HTTP_PORT || 8082);
  if (!Number.isInteger(httpPort) || httpPort < 1 || httpPort > 65535) {
    throw new Error(`invalid SHEPOD_HTTP_PORT: ${env.SHEPOD_HTTP_PORT}`);
  }
  return {
    agent: agent.data,
    coreUrl: env.SHEPOD_CORE_URL || "ws://localhost:8081",
    secretsDir: env.SHEPOD_SECRETS_DIR || "/run/secrets",
    httpPort,
  };
}
