import { AgentPath, type AgentStatus } from "@jbwittner/shepod-agent-protocol";
import { Controller, Get, Inject, UseFilters, UseGuards } from "@nestjs/common";
import { AGENT_OPTIONS, type AgentModuleOptions } from "../config/agent-options.ts";
import { CoreTokenGuard } from "./core-token.guard.ts";
import { EmptyUnauthorizedFilter } from "./empty-unauthorized.filter.ts";

/** The agent's status, read by the core with the token it holds for this agent. */
@Controller()
export class StatusController {
  readonly #status: () => AgentStatus;

  /** A controller giving the status of these options. */
  constructor(@Inject(AGENT_OPTIONS) options: Pick<AgentModuleOptions, "status">) {
    this.#status = options.status;
  }

  /** The agent's identity, version and connection; 401 with an empty body without the core token. */
  @Get(AgentPath.status)
  @UseGuards(CoreTokenGuard)
  @UseFilters(EmptyUnauthorizedFilter)
  status(): AgentStatus {
    return this.#status();
  }
}
