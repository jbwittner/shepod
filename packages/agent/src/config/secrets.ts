/** Environment variables that hold the agent's secrets; main.ts removes them once read. */
export const AgentSecretEnv = {
  coreToken: "SHEPOD_CORE_TOKEN",
  claudeToken: "SHEPOD_CLAUDE_OAUTH_TOKEN",
  openaiKey: "SHEPOD_OPENAI_API_KEY",
} as const;

/** The agent's secrets as read at startup; undefined for one that is not set. */
export type AgentSecrets = {
  /** The token this agent presents to the core. */
  coreToken: string | undefined;
  /** The owner's Claude token, given only to Claude's process. */
  claudeToken: string | undefined;
  /** An OpenAI key, which no provider of this agent uses: it is read only to ask for its removal. */
  openaiKey: string | undefined;
};

/**
 * The token this agent presents to the core, from SHEPOD_CORE_TOKEN without its surrounding
 * spaces; undefined when the variable is missing or blank, which /readyz and /status report.
 */
export function readCoreToken(env: NodeJS.ProcessEnv): string | undefined {
  return readSecret(env, AgentSecretEnv.coreToken);
}

/** The owner's Claude token, from SHEPOD_CLAUDE_OAUTH_TOKEN, read the same way. */
export function readClaudeToken(env: NodeJS.ProcessEnv): string | undefined {
  return readSecret(env, AgentSecretEnv.claudeToken);
}

/** The OpenAI key, from SHEPOD_OPENAI_API_KEY, read the same way. */
export function readOpenaiKey(env: NodeJS.ProcessEnv): string | undefined {
  return readSecret(env, AgentSecretEnv.openaiKey);
}

/** This variable's value without its surrounding spaces; undefined when it is missing or blank. */
function readSecret(env: NodeJS.ProcessEnv, name: string): string | undefined {
  let secret: string | undefined;
  const value = env[name]?.trim();
  if (value !== undefined && value !== "") {
    secret = value;
  }
  return secret;
}
