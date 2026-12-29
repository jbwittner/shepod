import {
  AgentProvider,
  type AgentProviderValue,
  AgentState,
  type AgentSummary,
} from "@jbwittner/shepod-common";

/** The name of each provider, as its users know it. */
const PROVIDER_LABELS: Record<AgentProviderValue, string> = {
  [AgentProvider.claudeCode]: "Claude Code",
  [AgentProvider.codex]: "Codex",
};

/** The line shown next to an agent: its state, its version when known, and what keeps it from working. */
export function describeAgent(agent: AgentSummary): string {
  let label: string = agent.state;
  if (agent.agentVersion !== undefined) {
    label = `${label} · v${agent.agentVersion}`;
  }
  if (agent.needsUpdate === true) {
    label = `${label} · needs updating`;
  }
  if (agent.missing !== undefined && agent.missing.length > 0) {
    label = `${label} · not ready`;
  }
  return label;
}

/**
 * Why this agent cannot take a message, as the core would refuse it; undefined when it can.
 * What it lacks or must remove is named, so that its owner knows what to correct.
 */
export function agentProblem(agent: AgentSummary): string | undefined {
  let problem: string | undefined;
  const missing = agent.missing ?? [];
  if (agent.state === AgentState.offline) {
    problem = "This agent is offline.";
  } else if (agent.needsUpdate === true) {
    problem = "This agent needs updating before it can answer.";
  } else if (missing.length > 0) {
    problem = `This agent is not ready, to correct: ${missing.join(", ")}.`;
  } else if (agent.configurationError !== undefined) {
    problem = `This agent cannot be used: ${agent.configurationError}`;
  }
  return problem;
}

/** Says how many deletions this agent did not confirm yet; undefined when none is known. */
export function pendingDeletionsLabel(agent: AgentSummary): string | undefined {
  const count = agent.pendingDeletions ?? 0;
  let label: string | undefined;
  if (count === 1) {
    label = "1 deletion waiting";
  } else if (count > 1) {
    label = `${count} deletions waiting`;
  }
  return label;
}

/** Whether the agent of this name can take a message; false for one the core no longer lists. */
export function isAgentAvailable(agents: AgentSummary[], name: string): boolean {
  const agent = agents.find((one) => one.name === name);
  return agent !== undefined && agentProblem(agent) === undefined;
}

/** The name of this provider to show to the user. */
export function providerLabel(provider: AgentProviderValue): string {
  return PROVIDER_LABELS[provider];
}
