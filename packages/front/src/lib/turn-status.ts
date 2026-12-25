import { AgentProvider, type AgentProviderValue } from "@jbwittner/shepod-common";

/** What the agent is called until its name is known. */
const UNKNOWN_AGENT = "The agent";

/**
 * The line at the end of a turn in progress, asking or not. A Codex agent goes on working while its
 * question is open; an unknown provider only waits.
 */
export function turnStatus(
  agent: string | undefined,
  provider: AgentProviderValue | undefined,
  isAsking: boolean,
): string {
  const name = agent ?? UNKNOWN_AGENT;
  let status: string;
  if (!isAsking) {
    status = `${name} is working…`;
  } else if (provider === AgentProvider.codex) {
    status = `${name} is working, and waits for your answer`;
  } else {
    status = `${name} waits for your answer`;
  }
  return status;
}
