import { type AgentList, CorePath } from "@jbwittner/shepod-common";
import { Controller, Get, Inject } from "@nestjs/common";

import { AGENT_REGISTRY, AgentRegistry } from "../agents/registry.ts";
import { ConfigurationService, ResolutionKind } from "../configuration/configuration.service.ts";

/** The front end's view of the agents. */
@Controller()
export class AgentsController {
  readonly #registry: AgentRegistry;
  readonly #configuration: ConfigurationService;

  /** A controller reading this registry and this configuration. */
  constructor(
    @Inject(AGENT_REGISTRY) registry: AgentRegistry,
    configuration: ConfigurationService,
  ) {
    this.#registry = registry;
    this.#configuration = configuration;
  }

  /** Every known agent with its state and what its profile says of it, sorted by name. */
  @Get(CorePath.agents)
  list(): AgentList {
    const agents = this.#registry.list(this.#configuration.requiredProtocolVersion);
    for (const agent of agents) {
      const resolved = this.#configuration.resolve(agent.name);
      if (resolved.kind === ResolutionKind.refused) {
        agent.configurationError = resolved.message;
      } else if (resolved.kind === ResolutionKind.ready) {
        const { description, model } = resolved.configuration.settings;
        if (description !== undefined) {
          agent.description = description;
        }
        if (model !== undefined) {
          agent.model = model;
        }
      }
    }
    return { agents };
  }
}
