import {
  type AgentProfile,
  type ApiError,
  ApiErrorCode,
  type Configuration,
  type ConfigurationCheck,
  ConfigurationPath,
  CorePath,
  HttpStatus,
  SKILL_FOLDER_PARAMETER,
  type SkillDocument,
} from "@jbwittner/shepod-common";
import {
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
} from "@nestjs/common";

import { AGENT_REGISTRY, AgentRegistry } from "../agents/registry.ts";
import { ConfigurationService } from "../configuration/configuration.service.ts";

/** Name of the agent's name in the route's path. */
const NAME_PARAMETER = "name";

/** Why a check is refused when the core follows no repository. */
const NO_REPOSITORY: ApiError = {
  code: ApiErrorCode.noRepository,
  message: "No repository is configured.",
};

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

  /**
   * Checks the repository now, and answers once this is done; a check that fails is an answer too.
   * 409 without a repository: nothing was checked, so nothing failed.
   */
  @Post(CorePath.configurationCheck)
  @HttpCode(HttpStatus.ok)
  async check(): Promise<ConfigurationCheck> {
    if (this.view().repository === undefined) {
      throw new ConflictException(NO_REPOSITORY);
    }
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

  /** The SKILL.md of the skill of this folder; 404 when there is none that can be shown. */
  @Get(CorePath.configurationSkill)
  skill(@Query(SKILL_FOLDER_PARAMETER) folder: unknown): SkillDocument {
    let skill: SkillDocument | undefined;
    // A parameter given twice is a list.
    if (typeof folder === "string") {
      skill = this.#configuration.skillOf(folder);
    }
    if (skill === undefined) {
      throw new NotFoundException();
    }
    return skill;
  }
}
