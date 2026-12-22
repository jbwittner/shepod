import { posix } from "node:path";

import {
  type AgentProfile,
  CheckOutcome,
  type Configuration,
  type ConfigurationCheck,
  type ConfiguredAgent,
  log,
  ProfileFolder,
  PROFILES_PROTOCOL_VERSION,
  type RepositorySkill,
  type SkillDocument,
  type TurnConfiguration,
  TURNS_PROTOCOL_VERSION,
} from "@jbwittner/shepod-common";

import { StoreUnavailableError } from "../conversations/conversation-store.ts";
import type { ConfigurationStore, StoredConfiguration } from "./configuration-store.ts";
import { type GitRepository, RepositoryError } from "./git-repository.ts";
import { readConfiguration, ROOT_FILE_NAME } from "./read-configuration.ts";
import {
  type AgentConfiguration,
  AgentResultKind,
  type ListedSkill,
} from "./repository-configuration.ts";
import { SKILL_FILE_NAME } from "./skill.ts";

/** Time between the end of a check and the start of the next one. */
const CHECK_INTERVAL_MS = 60_000;

/** The same time while the stored version could not be read: the database is often late at startup. */
const STORE_RETRY_DELAY_MS = 2_000;

/** Longest duration of a check, download included. */
const CHECK_TIMEOUT_MS = 60_000;

/** Why no agent can be used before the first version. */
const NOT_READ_MESSAGE = "The configuration repository has not been read yet.";

/** Why an agent of the core that the repository ignores cannot be used. */
const NOT_LISTED_MESSAGE = `\`${ROOT_FILE_NAME}\` does not list this agent.`;

/** Why a check failed when the version could not be read or written in Postgres. */
const STORE_FAILED_MESSAGE = "The database is unavailable.";

/** Why a check failed for a reason that has no words for the user. */
const UNKNOWN_FAILURE_MESSAGE = "The repository could not be checked.";

/** What the service needs of a repository; tests give one in memory. */
export type ConfigurationSource = Pick<GitRepository, "latestCommit" | "readTree">;

/** The repository to follow. */
export type FollowedRepository = { url: string; branch: string; source: ConfigurationSource };

/** Whether an agent takes turns, and with what. */
export const ResolutionKind = { default: "default", ready: "ready", refused: "refused" } as const;

/** What an agent uses for its next turn: the default settings, a version, or nothing and why. */
export type ResolvedConfiguration =
  | { kind: typeof ResolutionKind.default }
  | { kind: typeof ResolutionKind.ready; configuration: TurnConfiguration }
  | { kind: typeof ResolutionKind.refused; message: string };

/** The way a check ended. */
type Outcome = ConfigurationCheck["outcome"];

/** The last check that ended. */
type LastCheck = { at: Date; error: string | undefined };

/**
 * The configuration of the agents: reads the repository at startup, every minute and on demand,
 * one check at a time, and keeps the last version read, which a failed check never replaces.
 */
export class ConfigurationService {
  readonly #repository: FollowedRepository | undefined;
  readonly #store: ConfigurationStore;
  readonly #stop = new AbortController();
  #current: StoredConfiguration | undefined;
  #lastCheck: LastCheck | undefined;
  #failingSince: Date | undefined;
  #checking: Promise<Outcome> | undefined;
  #timer: NodeJS.Timeout | undefined;
  /** True once the stored version, or its absence, is known. */
  #isLoaded = false;
  /** True once this core read a version itself: a stored one may have been checked by older rules. */
  #hasRead = false;
  #isStarted = false;
  readonly #listeners: (() => void)[] = [];

  /** A service that follows this repository, or gives the default settings when there is none. */
  constructor(repository: FollowedRepository | undefined, store: ConfigurationStore) {
    this.#repository = repository;
    this.#store = store;
  }

  /** The oldest contract an agent may speak to take turns: it must apply the profiles when there are some. */
  get requiredProtocolVersion(): number {
    let version = TURNS_PROTOCOL_VERSION;
    if (this.#repository !== undefined) {
      version = PROFILES_PROTOCOL_VERSION;
    }
    return version;
  }

  /** Calls this listener, which must not throw, each time another version comes into use. */
  onVersion(listener: () => void): void {
    this.#listeners.push(listener);
  }

  /** Starts the checks without waiting: the core serves meanwhile. */
  onApplicationBootstrap(): void {
    if (this.#repository !== undefined) {
      this.#isStarted = true;
      void this.check();
    }
  }

  /** Stops the checks, and the one in progress. */
  onModuleDestroy(): void {
    this.#stop.abort();
    clearTimeout(this.#timer);
  }

  /** Checks the repository now, or waits for the check in progress; never rejects. */
  check(): Promise<Outcome> {
    if (this.#checking === undefined) {
      clearTimeout(this.#timer);
      this.#checking = this.#runCheck().finally(() => {
        this.#checking = undefined;
        this.#planNextCheck();
      });
    }
    return this.#checking;
  }

  /** What an agent uses for a turn that starts now. */
  resolve(agent: string): ResolvedConfiguration {
    let resolved: ResolvedConfiguration;
    const configuration = this.#current?.configuration;
    if (this.#repository === undefined) {
      resolved = { kind: ResolutionKind.default };
    } else if (configuration === undefined) {
      resolved = { kind: ResolutionKind.refused, message: NOT_READ_MESSAGE };
    } else if (configuration.error !== undefined) {
      resolved = { kind: ResolutionKind.refused, message: configuration.error };
    } else {
      const result = this.#find(agent)?.result;
      if (result === undefined) {
        resolved = { kind: ResolutionKind.refused, message: NOT_LISTED_MESSAGE };
      } else if (result.kind === AgentResultKind.refused) {
        resolved = { kind: ResolutionKind.refused, message: result.message };
      } else {
        const { settings, soul, files } = result.content;
        const turnConfiguration: TurnConfiguration = {
          commit: configuration.commit,
          settings,
          files,
        };
        if (soul !== undefined) {
          turnConfiguration.soul = soul;
        }
        resolved = { kind: ResolutionKind.ready, configuration: turnConfiguration };
      }
    }
    return resolved;
  }

  /** What the front end shows: the version in use, the last check, and what shepod.yaml and the skills hold. */
  view(knownAgents: string[]): Configuration {
    const view: Configuration = { agents: [], skills: [] };
    if (this.#repository !== undefined) {
      const { url, branch } = this.#repository;
      view.repository = { url, branch };
      const listed = this.#current?.configuration.agents ?? [];
      view.agents = listed.map((agent) => toLine(agent, knownAgents.includes(agent.name)));
      if (this.#current !== undefined) {
        const { configuration, readAt } = this.#current;
        view.skills = configuration.skills.map(toSkillLine);
        if (configuration.isSkillListCut === true) {
          view.isSkillListCut = true;
        }
        view.version = { commit: configuration.commit, readAt: readAt.toISOString() };
        if (configuration.error !== undefined) {
          view.version.error = configuration.error;
        }
      }
      if (this.#lastCheck !== undefined) {
        view.lastCheck = { at: this.#lastCheck.at.toISOString() };
        if (this.#lastCheck.error !== undefined) {
          view.lastCheck.error = this.#lastCheck.error;
        }
        if (this.#failingSince !== undefined) {
          view.lastCheck.failingSince = this.#failingSince.toISOString();
        }
      }
    }
    return view;
  }

  /** What this agent receives, in detail; undefined when it has nothing usable. */
  profileOf(agent: string): AgentProfile | undefined {
    let profile: AgentProfile | undefined;
    const result = this.#find(agent)?.result;
    if (result?.kind === AgentResultKind.ready) {
      const { settings, soul, skills, subagents, files } = result.content;
      const documents = new Map(files.map((file) => [file.path, file.content]));
      profile = {
        name: agent,
        settings,
        skills: skills.map((skill) => {
          const path = posix.join(ProfileFolder.skills, skill.name, SKILL_FILE_NAME);
          return {
            ...skill,
            document: Buffer.from(documents.get(path) ?? "", "base64").toString(),
          };
        }),
        subagents,
      };
      if (soul !== undefined) {
        profile.soul = soul;
      }
    }
    return profile;
  }

  /** The document of the skill of this folder; undefined when there is none that can be shown. */
  skillOf(folder: string): SkillDocument | undefined {
    let skill: SkillDocument | undefined;
    const listed = this.#current?.configuration.skills.find((one) => one.folder === folder);
    if (listed?.document !== undefined) {
      skill = { folder, document: listed.document };
    }
    return skill;
  }

  /** The entry of this agent in the version in use. */
  #find(agent: string): AgentConfiguration | undefined {
    return this.#current?.configuration.agents.find((one) => one.name === agent);
  }

  /** Plans the next check, sooner while the stored version is unknown; nothing before the start or once stopped. */
  #planNextCheck(): void {
    if (this.#isStarted && !this.#stop.signal.aborted) {
      let delay = CHECK_INTERVAL_MS;
      if (!this.#isLoaded) {
        delay = STORE_RETRY_DELAY_MS;
      }
      this.#timer = setTimeout(() => {
        void this.check();
      }, delay);
    }
  }

  /** Runs one check and records how it ended; never rejects. */
  async #runCheck(): Promise<Outcome> {
    let outcome: Outcome = CheckOutcome.failed;
    let error: string | undefined;
    let isRepositoryFailing = false;
    try {
      if (this.#repository !== undefined) {
        await this.#load(this.#repository);
        outcome = await this.#refresh(this.#repository);
      }
    } catch (failure: unknown) {
      if (failure instanceof StoreUnavailableError) {
        error = STORE_FAILED_MESSAGE;
      } else {
        isRepositoryFailing = true;
        error = UNKNOWN_FAILURE_MESSAGE;
        if (failure instanceof RepositoryError) {
          error = failure.message;
        } else {
          logUnexpected(failure);
        }
      }
    }
    if (!this.#stop.signal.aborted) {
      const isNewReason = error !== undefined && error !== this.#lastCheck?.error;
      if (isNewReason) {
        log("warn", "configuration not checked", { reason: error });
      }
      this.#lastCheck = { at: new Date(), error };
      const canTell = error === undefined || isRepositoryFailing;
      if (canTell) {
        await this.#recordFailure(error);
      }
    }
    return outcome;
  }

  /** Reads the stored version once, before anything is compared with it. */
  async #load({ url, branch }: FollowedRepository): Promise<void> {
    if (!this.#isLoaded) {
      this.#current = await this.#store.load(url, branch);
      this.#failingSince = this.#current?.failingSince;
      this.#isLoaded = true;
      if (this.#current !== undefined) {
        this.#tellVersion();
      }
    }
  }

  /** Reads the last commit, unless it is the version in use, and replaces this one in a single step. */
  async #refresh({ url, branch, source }: FollowedRepository): Promise<Outcome> {
    let outcome: Outcome = CheckOutcome.unchanged;
    const signal = AbortSignal.any([this.#stop.signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]);
    const latest = await source.latestCommit(signal);
    const isNeeded = latest !== this.#current?.configuration.commit || !this.#hasRead;
    if (isNeeded) {
      const configuration = await source.readTree(signal, (commit, tree) =>
        readConfiguration(tree, commit),
      );
      const isNewCommit = configuration.commit !== this.#current?.configuration.commit;
      const next: StoredConfiguration = {
        url,
        branch,
        readAt: new Date(),
        failingSince: undefined,
        configuration,
      };
      // Stored first: a version that is used is found again after a restart.
      await this.#store.save(next);
      this.#current = next;
      this.#hasRead = true;
      this.#tellVersion();
      if (isNewCommit) {
        outcome = CheckOutcome.newVersion;
        logVersion(next);
      }
    }
    return outcome;
  }

  /** Tells the listeners that a version was put in use. */
  #tellVersion(): void {
    for (const listener of this.#listeners) {
      listener();
    }
  }

  /** Keeps the date of the first of several failures, or forgets it once a check works. */
  async #recordFailure(error: string | undefined): Promise<void> {
    const wasFailing = this.#failingSince !== undefined;
    const isFailing = error !== undefined;
    if (isFailing !== wasFailing) {
      this.#failingSince = undefined;
      if (isFailing) {
        this.#failingSince = new Date();
      } else {
        log("info", "configuration checked again");
      }
      if (this.#current !== undefined) {
        this.#current = { ...this.#current, failingSince: this.#failingSince };
        await this.#store.save(this.#current).catch(() => {
          // Only the date shown after a restart is lost.
          log("warn", "the date of a failed check was not stored");
        });
      }
    }
  }
}

/** A skill as the front end lists it, without its document. */
function toSkillLine({ document: _document, ...line }: ListedSkill): RepositorySkill {
  return line;
}

/** The line of the list for an agent of shepod.yaml. */
function toLine(agent: AgentConfiguration, isKnown: boolean): ConfiguredAgent {
  const { name, profile, skillFolders, result } = agent;
  const line: ConfiguredAgent = { name, isKnown, skillFolders };
  if (profile !== undefined) {
    line.profile = profile;
  }
  if (result.kind === AgentResultKind.refused) {
    line.error = result.message;
  }
  return line;
}

/** Logs an error that the service did not expect: its name and its code only, since its words may quote a file. */
function logUnexpected(failure: unknown): void {
  let error: string = typeof failure;
  let code: unknown;
  if (failure instanceof Error) {
    error = failure.name;
    code = (failure as NodeJS.ErrnoException).code;
  }
  log("error", "a check failed unexpectedly", { error, code });
}

/** Logs a new version: its commit, and what is wrong in it by name. */
function logVersion({ configuration }: StoredConfiguration): void {
  const refused = configuration.agents
    .filter((agent) => agent.result.kind === AgentResultKind.refused)
    .map((agent) => agent.name);
  const { commit, error, agents } = configuration;
  log("info", "configuration read", { commit, agents: agents.length, refused, error });
}
