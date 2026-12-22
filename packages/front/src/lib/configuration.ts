import {
  type AgentProfile,
  AgentProfileSchema,
  CheckOutcome,
  type Configuration,
  ConfigurationCheckSchema,
  ConfigurationPath,
  ConfigurationSchema,
  CorePath,
  HttpStatus,
  SkillDocumentSchema,
} from "@jbwittner/shepod-common";

import type { Fetcher } from "./session.ts";

/** What a check asked for by the visitor gave: the configuration now in use if known, and words for them. */
export type CheckResult = { configuration: Configuration | undefined; message: string };

/** One setting of an agent, in words. */
export type SettingLine = { label: string; value: string };

/** Characters of a commit that people write. */
const SHORT_COMMIT_LENGTH = 7;

/** What ends the address of many repositories, and says nothing. */
const GIT_SUFFIX = /\.git$/;

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

/** Writes a number the way the page's language does: 1,000. */
const COUNT_FORMAT = new Intl.NumberFormat("en");

/** What the core read in the repository; undefined when the core does not give it. */
export async function readConfiguration(fetcher: Fetcher): Promise<Configuration | undefined> {
  let configuration: Configuration | undefined;
  try {
    const response = await fetcher(CorePath.configuration);
    if (response.status === HttpStatus.ok) {
      configuration = ConfigurationSchema.safeParse(await response.json()).data;
    }
  } catch {
    // The core could not be reached, or did not answer JSON: there is nothing to show.
  }
  return configuration;
}

/** Asks the core to check the repository now, and waits for the end of the check. Never throws. */
export async function checkRepository(fetcher: Fetcher): Promise<CheckResult> {
  const result: CheckResult = {
    configuration: undefined,
    message: "The core cannot be reached. Try again in a moment.",
  };
  try {
    const response = await fetcher(CorePath.configurationCheck, { method: "POST" });
    if (response.status === HttpStatus.ok) {
      const check = ConfigurationCheckSchema.parse(await response.json());
      result.configuration = check.configuration;
      if (check.outcome === CheckOutcome.newVersion) {
        result.message = "A new version is in use.";
      } else if (check.outcome === CheckOutcome.unchanged) {
        result.message = "Nothing new.";
      } else {
        result.message = "The check failed.";
      }
    } else if (response.status === HttpStatus.unauthorized) {
      result.message = "Your session has ended. Sign in again.";
    }
  } catch {
    // The core could not be reached, or broke the contract: the message says so already.
  }
  return result;
}

/** What this agent receives; undefined when it has nothing usable, or the core does not answer. */
export async function readAgentProfile(
  name: string,
  fetcher: Fetcher,
): Promise<AgentProfile | undefined> {
  let profile: AgentProfile | undefined;
  try {
    const response = await fetcher(ConfigurationPath.agentProfile(encodeURIComponent(name)));
    if (response.status === HttpStatus.ok) {
      profile = AgentProfileSchema.safeParse(await response.json()).data;
    }
  } catch {
    // The core could not be reached, or did not answer JSON: there is no profile to show.
  }
  return profile;
}

/** The SKILL.md of the skill of this folder; undefined when there is none, or the core does not answer. */
export async function readSkillDocument(
  folder: string,
  fetcher: Fetcher,
): Promise<string | undefined> {
  let document: string | undefined;
  try {
    const response = await fetcher(ConfigurationPath.skill(folder));
    if (response.status === HttpStatus.ok) {
      document = SkillDocumentSchema.safeParse(await response.json()).data?.document;
    }
  } catch {
    // The core could not be reached, or did not answer JSON: there is no document to show.
  }
  return document;
}

/** Why the repository gives nothing at all to show; undefined when it does, or without a repository. */
export function versionProblem({ repository, version }: Configuration): string | undefined {
  let problem: string | undefined;
  if (repository !== undefined && version === undefined) {
    problem = "The configuration repository has not been read yet.";
  } else {
    problem = version?.error;
  }
  return problem;
}

/** The repository, its branch and the commit in use, on one line; empty without a repository. */
export function describeVersion({ repository, version }: Configuration): string {
  let line = "";
  if (repository !== undefined) {
    const { host, pathname } = new URL(repository.url);
    line = `${host}${pathname.replace(GIT_SUFFIX, "")} · ${repository.branch}`;
    if (version !== undefined) {
      line = `${line} @ ${version.commit.slice(0, SHORT_COMMIT_LENGTH)}`;
    }
  }
  return line;
}

/** When the repository was last checked, seen from now in milliseconds. */
export function describeLastCheck({ lastCheck }: Configuration, now: number): string {
  let words = "not checked yet";
  if (lastCheck !== undefined) {
    words = `checked ${describeDuration(now - Date.parse(lastCheck.at))} ago`;
  }
  return words;
}

/** What keeps the agents from using what the repository holds now; undefined when nothing does. */
export function configurationWarning(
  { version, lastCheck }: Configuration,
  now: number,
): string | undefined {
  let warning: string | undefined;
  if (version?.error !== undefined) {
    warning = `No agent can take a message: ${version.error}`;
  } else if (lastCheck?.error !== undefined) {
    let start = "The last check failed";
    if (lastCheck.failingSince !== undefined) {
      const duration = describeDuration(now - Date.parse(lastCheck.failingSince));
      start = `The checks have been failing for ${duration}`;
    }
    let effect = "The last version read stays in use.";
    if (version === undefined) {
      effect = "No agent can take a message until the repository is read once.";
    }
    warning = `${start}: ${lastCheck.error} ${effect}`;
  }
  return warning;
}

/** The settings of an agent in words, a limit that is not set included. */
export function describeSettings(settings: AgentProfile["settings"]): SettingLine[] {
  const { provider, model, effort, maxTurns, permissions } = settings;
  let steps = "no limit";
  if (maxTurns !== undefined) {
    steps = `${COUNT_FORMAT.format(maxTurns)} at most`;
  }
  return [
    { label: "Provider", value: provider },
    { label: "Model", value: model },
    { label: "Effort", value: effort },
    { label: "Steps per message", value: steps },
    { label: "Permissions", value: permissions },
  ];
}

/** A duration in its largest unit, rounded down; zero when the clocks disagree. */
function describeDuration(milliseconds: number): string {
  const duration = Math.max(milliseconds, 0);
  let words: string;
  if (duration < MINUTE_MS) {
    words = `${Math.floor(duration / SECOND_MS)} s`;
  } else if (duration < HOUR_MS) {
    words = `${Math.floor(duration / MINUTE_MS)} min`;
  } else {
    words = `${Math.floor(duration / HOUR_MS)} h`;
  }
  return words;
}
