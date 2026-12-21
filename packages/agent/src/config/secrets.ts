/** Environment variables that hold the agent's secrets; main.ts removes them once read. */
export const AgentSecretEnv = {
  coreToken: "SHEPOD_CORE_TOKEN",
} as const;

/**
 * The token this agent presents to the core, from SHEPOD_CORE_TOKEN without its surrounding
 * spaces; undefined when the variable is missing or blank, which /readyz and /status report.
 */
export function readCoreToken(env: NodeJS.ProcessEnv): string | undefined {
  let token: string | undefined;
  const value = env[AgentSecretEnv.coreToken]?.trim();
  if (value !== undefined && value !== "") {
    token = value;
  }
  return token;
}
