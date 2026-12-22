import type { AgentSummary, Conversation } from "@jbwittner/shepod-common";
import { createContext } from "svelte";

/** What the pages of the application share: the agents and the conversations, as last read. */
export type Workspace = {
  /** Undefined until the core gave them once. */
  readonly agents: AgentSummary[] | undefined;
  readonly conversations: Conversation[];
  /** Reads both again, after something that may have changed them. Never throws. */
  refresh: () => Promise<void>;
  /** Leaves for the sign-in page, once the session has ended. */
  leave: () => Promise<void>;
};

/** Gives the workspace the application's layout set, and sets it. */
export const [getWorkspace, setWorkspace] = createContext<Workspace>();
