import type { AgentProfile, Configuration } from "@jbwittner/shepod-common";

import {
  checkRepository,
  readAgentProfile,
  readConfiguration,
  readSkillDocument,
} from "./configuration.ts";
import type { Fetcher } from "./session.ts";

/** The two lists whose rows open. */
export const RowKind = { agent: "agent", skill: "skill" } as const;

/** The row that is open, and its detail; undefined while it is read, isUnread when it could not be. */
export type OpenedRow = { key: string; isUnread: boolean } & (
  | { kind: typeof RowKind.agent; profile?: AgentProfile }
  | { kind: typeof RowKind.skill; document?: string }
);

/** What the "Configuration" page shows. */
export type ConfigurationView = {
  /** Undefined until the core gave it once. */
  configuration: Configuration | undefined;
  /** Whether the last read failed: what is shown may be old. */
  isUnread: boolean;
  isChecking: boolean;
  /** What the last check asked for by the visitor gave; empty before the first one. */
  checkMessage: string;
  /** One row at a time, of either list. */
  opened: OpenedRow | undefined;
};

/** The page before the first read. */
export const UNREAD_CONFIGURATION: ConfigurationView = {
  configuration: undefined,
  isUnread: false,
  isChecking: false,
  checkMessage: "",
  opened: undefined,
};

/** What a reader needs, and whom it tells what to show. */
export type ConfigurationReaderOptions = {
  fetcher: Fetcher;
  onChange: (view: ConfigurationView) => void;
};

/** Reads the configuration and the detail of the open row, whatever the order of the answers. */
export class ConfigurationReader {
  private readonly options: ConfigurationReaderOptions;
  private view: ConfigurationView = UNREAD_CONFIGURATION;
  /** Numbers of the last read asked for, and of the last one shown. */
  private askedRead = 0;
  private shownRead = 0;
  /** Number of the last detail asked for: only its answer is shown. */
  private askedDetail = 0;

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

  /** Opens this agent and reads what it receives, or closes it. Never throws. */
  async toggleAgent(name: string): Promise<void> {
    await this.toggle({ kind: RowKind.agent, key: name, isUnread: false });
  }

  /** Opens the skill of this folder and reads its document, or closes it. Never throws. */
  async toggleSkill(folder: string): Promise<void> {
    await this.toggle({ kind: RowKind.skill, key: folder, isUnread: false });
  }

  /** Opens this row in place of the one that is open, or closes it when it is this one. */
  private async toggle(row: OpenedRow): Promise<void> {
    const { opened } = this.view;
    const isOpen = opened?.kind === row.kind && opened.key === row.key;
    if (isOpen) {
      this.close();
    } else {
      this.change({ opened: row });
      await this.readDetail(row);
    }
  }

  /** Closes the open row, whose detail may still be on its way. */
  private close(): void {
    this.askedDetail += 1;
    this.change({ opened: undefined });
  }

  /** Reads the detail of this open row, then shows it unless another one was asked for meanwhile. */
  private async readDetail({ kind, key }: OpenedRow): Promise<void> {
    this.askedDetail += 1;
    const number = this.askedDetail;
    let opened: OpenedRow;
    if (kind === RowKind.agent) {
      const profile = await readAgentProfile(key, this.options.fetcher);
      opened = { kind, key, isUnread: profile === undefined };
      if (profile !== undefined) {
        opened.profile = profile;
      }
    } else {
      const document = await readSkillDocument(key, this.options.fetcher);
      opened = { kind, key, isUnread: document === undefined };
      if (document !== undefined) {
        opened.document = document;
      }
    }
    if (number === this.askedDetail) {
      this.change({ opened });
    }
  }

  /** Shows this configuration; a new version changes the detail of the open row, or closes it. */
  private async show(configuration: Configuration): Promise<void> {
    const isNewVersion = configuration.version?.readAt !== this.view.configuration?.version?.readAt;
    const { opened } = this.view;
    this.change({ configuration });
    if (isNewVersion && opened !== undefined) {
      if (canOpen(opened, configuration)) {
        await this.readDetail(opened);
      } else {
        this.close();
      }
    }
  }

  /** Changes these parts of the page. */
  private change(parts: Partial<ConfigurationView>): void {
    this.view = { ...this.view, ...parts };
    this.options.onChange(this.view);
  }
}

/** Whether this row is still in the configuration, without an error. */
function canOpen({ kind, key }: OpenedRow, { agents, skills }: Configuration): boolean {
  let row: { error?: string | undefined } | undefined;
  if (kind === RowKind.agent) {
    row = agents.find((agent) => agent.name === key);
  } else {
    row = skills.find((skill) => skill.folder === key);
  }
  return row !== undefined && row.error === undefined;
}
