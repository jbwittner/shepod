import { type AgentList, CorePath } from "@jbwittner/shepod-common";
import { Controller, Get, Inject } from "@nestjs/common";

import { AgentTurns } from "../agents/agent-turns.ts";
import { AGENT_REGISTRY, AgentRegistry } from "../agents/registry.ts";
import { ResolutionKind } from "../configuration/configuration.service.ts";

/** The front end's view of the agents. */
@Controller()
export class AgentsController {
  readonly #registry: AgentRegistry;
  readonly #turns: AgentTurns;

  /** A controller reading this registry, and the configurations as the turns receive them. */
  constructor(@Inject(AGENT_REGISTRY) registry: AgentRegistry, turns: AgentTurns) {
    this.#registry = registry;
    this.#turns = turns;
  }

  /** Every known agent with its state and what its profile says of it, sorted by name. */
  @Get(CorePath.agents)
  list(): AgentList {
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
    }
    return { agents };
  }
}
