import { type AgentList, type AgentSummary, CorePath } from "@jbwittner/shepod-front-api";
import { Controller, Get, Inject } from "@nestjs/common";

/** What the agents' route needs from the registry. */
export type AgentListing = { list(): AgentSummary[] };

/** Injection token of the registry, which the module receives already built. */
export const AGENT_REGISTRY = Symbol("AgentRegistry");

/** The front end's view of the agents. */
@Controller()
export class AgentsController {
  readonly #registry: AgentListing;

  /** A controller reading this registry. */
  constructor(@Inject(AGENT_REGISTRY) registry: AgentListing) {
    this.#registry = registry;
  }

  /** Every known agent with its state, sorted by name. */
  @Get(CorePath.agents)
  list(): AgentList {
    return { agents: this.#registry.list() };
  }
}
