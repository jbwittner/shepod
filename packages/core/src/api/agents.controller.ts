import { type AgentList, CorePath } from "@jbwittner/shepod-common";
import { Controller, Get, Inject } from "@nestjs/common";

import { AgentDeletions } from "../agents/agent-deletions.ts";
import { AgentTurns } from "../agents/agent-turns.ts";
import { AGENT_REGISTRY, AgentRegistry } from "../agents/registry.ts";
import { ResolutionKind } from "../configuration/configuration.service.ts";

/** The front end's view of the agents. */
@Controller()
export class AgentsController {
  readonly #registry: AgentRegistry;
  readonly #turns: AgentTurns;
  readonly #deletions: AgentDeletions;

  /** A controller reading this registry, the configurations as the turns receive them, and the deletions. */
  constructor(
    @Inject(AGENT_REGISTRY) registry: AgentRegistry,
    turns: AgentTurns,
    deletions: AgentDeletions,
  ) {
    this.#registry = registry;
    this.#turns = turns;
    this.#deletions = deletions;
  }

  /** Every known agent with its state, what its profile says of it and its pending deletions, sorted by name. */
  @Get(CorePath.agents)
  async list(): Promise<AgentList> {
    const pendingDeletions = await this.#deletions.countByAgent();
    const agents = this.#registry.list();
    for (const agent of agents) {
      const resolved = this.#turns.configurationOf(agent.name);
      if (resolved.kind === ResolutionKind.refused) {
        agent.configurationError = resolved.message;
      } else if (resolved.kind === ResolutionKind.ready) {
        const { description } = resolved.configuration.settings;
        if (description !== undefined) {
          agent.description = description;
        }
      }
      const count = pendingDeletions.get(agent.name);
      if (count !== undefined) {
        agent.pendingDeletions = count;
      }
    }
    return { agents };
  }
}
