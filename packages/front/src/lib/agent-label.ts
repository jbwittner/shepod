import type { AgentSummary } from "@jbwittner/shepod-front-api";

/** The line shown next to an agent: its state, its version when known, and if it needs updating. */
export function describeAgent(agent: AgentSummary): string {
  let label: string = agent.state;
  if (agent.agentVersion !== undefined) {
    label = `${label} · v${agent.agentVersion}`;
  }
  if (agent.needsUpdate === true) {
    label = `${label} · needs updating`;
  }
  return label;
}
