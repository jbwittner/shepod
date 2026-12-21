import { AgentListSchema, type AgentSummary, CorePath, HttpStatus } from "@jbwittner/shepod-common";

import type { Fetcher } from "./session.ts";

/** Every agent the core knows, online or not; undefined when the core does not give them. */
export async function readAgents(fetcher: Fetcher): Promise<AgentSummary[] | undefined> {
  let agents: AgentSummary[] | undefined;
  try {
    const response = await fetcher(CorePath.agents);
    if (response.status === HttpStatus.ok) {
      const list = AgentListSchema.safeParse(await response.json());
      if (list.success) {
        agents = list.data.agents;
      }
    }
  } catch {
    // The core could not be reached, or did not answer JSON: there is no list to show.
  }
  return agents;
}
