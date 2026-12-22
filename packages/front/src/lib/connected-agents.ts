import type { AgentSummary, Configuration } from "@jbwittner/shepod-common";

import { versionProblem } from "./configuration.ts";

/** A line of the "Connected agents" tab: an agent, and what the repository says of it. */
export type ConnectedLine = {
  name: string;
  /** Undefined for an agent of the repository that the core does not know. */
  agent: AgentSummary | undefined;
  /** Empty when the repository says nothing of this agent alone. */
  note: string;
  isWarning: boolean;
};

/** What the tab shows, and the number it carries. */
export type ConnectedAgents = {
  lines: ConnectedLine[];
  /** What is wrong for every agent at once, said once. */
  problem: string | undefined;
  /** What needs attention between the repository and the core; an offline agent does not count. */
  warningCount: number;
};

/** The agents that the core knows, then those that only the repository lists. */
export function connectedAgents(
  agents: AgentSummary[],
  configuration: Configuration | undefined,
): ConnectedAgents {
  const listed = configuration?.agents ?? [];
  let problem: string | undefined;
  if (configuration !== undefined) {
    problem = versionProblem(configuration);
  }
  const lines = agents.map((agent) => {
    const line: ConnectedLine = { name: agent.name, agent, note: "", isWarning: false };
    if (problem === undefined) {
      if (agent.configurationError !== undefined) {
        line.note = agent.configurationError;
        line.isWarning = true;
      } else if (listed.some(({ name }) => name === agent.name)) {
        line.note = "listed";
      }
    }
    return line;
  });
  for (const { name, isKnown } of listed) {
    if (!isKnown) {
      const note = "Listed, but the core has no agent of this name.";
      lines.push({ name, agent: undefined, note, isWarning: true });
    }
  }
  let warningCount = lines.filter((line) => line.isWarning).length;
  if (problem !== undefined) {
    warningCount += 1;
  }
  return { lines, problem, warningCount };
}
