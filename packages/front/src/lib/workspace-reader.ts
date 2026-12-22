import type { AgentSummary, Conversation } from "@jbwittner/shepod-common";

import { readAgents } from "./agents.ts";
import { readConversations } from "./conversations.ts";
import { CoreState, type CoreStateValue, readCoreState } from "./core-state.ts";
import { type Fetcher, readSession, SessionStatus } from "./session.ts";

/** What the application shows on every page; the agents are undefined until the core gave them once. */
export type WorkspaceLists = {
  core: CoreStateValue;
  agents: AgentSummary[] | undefined;
  conversations: Conversation[];
};

/** The lists before the first read. */
export const UNREAD_LISTS: WorkspaceLists = {
  core: CoreState.checking,
  agents: undefined,
  conversations: [],
};

/** What a reader needs, and whom it tells what it read. */
export type WorkspaceReaderOptions = {
  fetcher: Fetcher;
  /** Called with the lists to show. */
  onRead: (lists: WorkspaceLists) => void;
  /** Called when the core gave no list because the session has ended. */
  onSignedOut: () => Promise<void>;
};

/** Reads the core's state, the agents and the conversations, whatever the order of the answers. */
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
    const [core, agents, conversations] = await Promise.all([
      readCoreState(fetcher),
      readAgents(fetcher),
      readConversations(fetcher),
    ]);
    if (number > this.shownRead) {
      this.shownRead = number;
      this.lists = {
        core,
        agents: agents ?? this.lists.agents,
        conversations: conversations ?? this.lists.conversations,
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
