import {
  type AgentProfile,
  type Configuration,
  type ConfigurationCheck,
  ConfigurationPath,
  CorePath,
  HttpStatus,
} from "@jbwittner/shepod-common";
import { Controller, Get, HttpCode, Inject, NotFoundException, Param, Post } from "@nestjs/common";

import { AGENT_REGISTRY, AgentRegistry } from "../agents/registry.ts";
import { ConfigurationService } from "../configuration/configuration.service.ts";

/** Name of the agent's name in the route's path. */
const NAME_PARAMETER = "name";

/** The agents' configuration for the front end: it is read here, and changed in Git only. */
@Controller()
export class ConfigurationController {
  readonly #registry: AgentRegistry;
  readonly #configuration: ConfigurationService;

  /** A controller on this configuration, for the agents of this registry. */
  constructor(
    @Inject(AGENT_REGISTRY) registry: AgentRegistry,
    configuration: ConfigurationService,
  ) {
    this.#registry = registry;
    this.#configuration = configuration;
  }

  /** The version in use, the last check, and what each agent uses. */
  @Get(CorePath.configuration)
  view(): Configuration {
    return this.#configuration.view(this.#registry.knownAgents());
  }

  /** Checks the repository now, and answers once this is done; a check that fails is an answer too. */
  @Post(CorePath.configurationCheck)
  @HttpCode(HttpStatus.ok)
  async check(): Promise<ConfigurationCheck> {
    const outcome = await this.#configuration.check();
    return { outcome, configuration: this.view() };
  }

  /** The settings, instructions and skills of an agent; 404 when it has none that can be used. */
  @Get(ConfigurationPath.agentProfile(`:${NAME_PARAMETER}`))
  profile(@Param(NAME_PARAMETER) name: string): AgentProfile {
    const profile = this.#configuration.profileOf(name);
    if (profile === undefined) {
      throw new NotFoundException();
    }
    return profile;
  }
}
