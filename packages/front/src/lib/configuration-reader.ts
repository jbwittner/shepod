import type { AgentProfile, Configuration } from "@jbwittner/shepod-common";

import { checkRepository, readAgentProfile, readConfiguration } from "./configuration.ts";
import type { Fetcher } from "./session.ts";

/** What the "Configuration" page shows. */
export type ConfigurationView = {
  /** Undefined until the core gave it once. */
  configuration: Configuration | undefined;
  /** Whether the last read failed: what is shown may be old. */
  isUnread: boolean;
  isChecking: boolean;
  /** What the last check asked for by the visitor gave; empty before the first one. */
  checkMessage: string;
  chosenName: string | undefined;
  /** What the chosen agent receives; undefined while it is read. */
  profile: AgentProfile | undefined;
  isProfileUnread: boolean;
};

/** The page before the first read. */
export const UNREAD_CONFIGURATION: ConfigurationView = {
  configuration: undefined,
  isUnread: false,
  isChecking: false,
  checkMessage: "",
  chosenName: undefined,
  profile: undefined,
  isProfileUnread: false,
};

/** What a reader needs, and whom it tells what to show. */
export type ConfigurationReaderOptions = {
  fetcher: Fetcher;
  onChange: (view: ConfigurationView) => void;
};

/** Reads the configuration and the chosen agent's profile, whatever the order of the answers. */
export class ConfigurationReader {
  private readonly options: ConfigurationReaderOptions;
  private view: ConfigurationView = UNREAD_CONFIGURATION;
  /** Numbers of the last read asked for, and of the last one shown. */
  private askedRead = 0;
  private shownRead = 0;
  /** Number of the last profile asked for: only its answer is shown. */
  private askedProfile = 0;

  /** A reader that has read nothing yet. */
  constructor(options: ConfigurationReaderOptions) {
    this.options = options;
  }

  /** Reads what the core knows; keeps what is shown when the core does not answer. Never throws. */
  async refresh(): Promise<void> {
    this.askedRead += 1;
    const number = this.askedRead;
    const configuration = await readConfiguration(this.options.fetcher);
    if (number > this.shownRead) {
      this.shownRead = number;
      this.change({ isUnread: configuration === undefined });
      if (configuration !== undefined) {
        await this.show(configuration);
      }
    }
  }

  /**
   * Has the core check the repository now, unless a check is running, and shows what it found.
   * Gives whether the core answered with its configuration. Never throws.
   */
  async check(): Promise<boolean> {
    let isAnswered = false;
    if (!this.view.isChecking) {
      this.change({ isChecking: true, checkMessage: "Checking…" });
      const { configuration, message } = await checkRepository(this.options.fetcher);
      this.change({ isChecking: false, checkMessage: message });
      if (configuration !== undefined) {
        isAnswered = true;
        // The reads asked for until now may have been answered before the check.
        this.shownRead = this.askedRead;
        this.change({ isUnread: false });
        await this.show(configuration);
      }
    }
    return isAnswered;
  }

  /** Shows this agent as chosen, then what it receives with each message. Never throws. */
  async choose(name: string): Promise<void> {
    this.askedProfile += 1;
    const number = this.askedProfile;
    let shown: AgentProfile | undefined;
    if (this.view.chosenName === name) {
      shown = this.view.profile;
    }
    this.change({ chosenName: name, profile: shown, isProfileUnread: false });
    const profile = await readAgentProfile(name, this.options.fetcher);
    if (number === this.askedProfile) {
      this.change({ profile, isProfileUnread: profile === undefined });
    }
  }

  /** Shows this configuration; a new version changes the chosen profile, or leaves none to show. */
  private async show(configuration: Configuration): Promise<void> {
    const isNewVersion = configuration.version?.readAt !== this.view.configuration?.version?.readAt;
    const { chosenName } = this.view;
    this.change({ configuration });
    if (isNewVersion && chosenName !== undefined) {
      const chosen = configuration.agents.find((agent) => agent.name === chosenName);
      const hasProfile = chosen !== undefined && chosen.error === undefined;
      if (hasProfile) {
        await this.choose(chosenName);
      } else {
        this.askedProfile += 1;
        this.change({ chosenName: undefined, profile: undefined, isProfileUnread: false });
      }
    }
  }

  /** Changes these parts of the page. */
  private change(parts: Partial<ConfigurationView>): void {
    this.view = { ...this.view, ...parts };
    this.options.onChange(this.view);
  }
}
