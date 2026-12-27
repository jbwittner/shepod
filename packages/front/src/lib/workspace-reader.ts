import type { AccountQuota, AgentSummary, Conversation } from "@jbwittner/shepod-common";

import { readAgents } from "./agents.ts";
import { readConversations } from "./conversations.ts";
import { CoreState, type CoreStateValue, readCoreState } from "./core-state.ts";
import { readQuotas } from "./quotas.ts";
import { type Fetcher, readSession, SessionStatus } from "./session.ts";

/** What the application shows on every page; the agents are undefined until the core gave them once. */
export type WorkspaceLists = {
  core: CoreStateValue;
  agents: AgentSummary[] | undefined;
  conversations: Conversation[];
  /** The last ones that the core gave: they never make the lists stale. */
  quotas: AccountQuota[];
  /** When the core last gave the agents and the conversations, in milliseconds; undefined before the first time. */
  readAt: number | undefined;
  /** Whether the last read missed a list: the one shown may be old. */
  isStale: boolean;
};

/** The lists before the first read. */
export const UNREAD_LISTS: WorkspaceLists = {
  core: CoreState.checking,
  agents: undefined,
  conversations: [],
  quotas: [],
  readAt: undefined,
  isStale: false,
};

/** Writes a date the way the page's language does: Dec 25, 14:05. */
const READ_AT_FORMAT = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * Says that the lists shown are out of date, and since when; undefined while they are not. The words
 * do not change with each read: a screen reader would read them again each time.
 */
export function staleNotice({ isStale, readAt }: WorkspaceLists): string | undefined {
  let notice: string | undefined;
  if (isStale && readAt === undefined) {
    notice = "The agents or the conversations could not be read.";
  } else if (isStale) {
    notice = `These lists are out of date: last read on ${READ_AT_FORMAT.format(readAt)}.`;
  }
  return notice;
}

/** What a reader needs, and whom it tells what it read. */
export type WorkspaceReaderOptions = {
  fetcher: Fetcher;
  /** Called with the lists to show. */
  onRead: (lists: WorkspaceLists) => void;
  /** Called when the core gave no list because the session has ended. */
  onSignedOut: () => Promise<void>;
};

/** Reads the core's state, the agents, the conversations and the quotas, whatever the order of the answers. */
export class WorkspaceReader {
  private readonly options: WorkspaceReaderOptions;
  private lists: WorkspaceLists = UNREAD_LISTS;
  /** Numbers of the last read asked for, and of the last one shown. */
  private askedRead = 0;
  private shownRead = 0;

  /** A reader that has read nothing yet. */
  constructor(options: WorkspaceReaderOptions) {
    this.options = options;
  }

  /**
   * Reads everything again; a list the core does not give stays as it was, and an answer older than
   * the one shown is dropped. Tells onSignedOut when the session has ended. Never throws.
   */
  async refresh(): Promise<void> {
    const { fetcher, onRead, onSignedOut } = this.options;
    this.askedRead += 1;
    const number = this.askedRead;
    const [core, agents, conversations, quotas] = await Promise.all([
      readCoreState(fetcher),
      readAgents(fetcher),
      readConversations(fetcher),
      readQuotas(fetcher),
    ]);
    if (number > this.shownRead) {
      this.shownRead = number;
      const isStale = agents === undefined || conversations === undefined;
      let { readAt } = this.lists;
      if (!isStale) {
        readAt = Date.now();
      }
      this.lists = {
        core,
        agents: agents ?? this.lists.agents,
        conversations: conversations ?? this.lists.conversations,
        quotas: quotas ?? this.lists.quotas,
        readAt,
        isStale,
      };
      onRead(this.lists);
    }
    if (agents === undefined || conversations === undefined) {
      const session = await readSession(fetcher);
      if (session.status === SessionStatus.signedOut) {
        await onSignedOut();
      }
    }
  }
}
