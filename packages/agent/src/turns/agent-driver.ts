import type { AgentEvent } from "@jbwittner/shepod-common";

/** What a driver needs to run one turn. */
export type DriverTurn = {
  conversationId: string;
  /** What the user wrote. */
  text: string;
  /** True when an earlier turn completed, so the driver should find a session to resume. */
  hasHistory: boolean;
  /** The conversation's own folder, which exists already. */
  folder: string;
};

/** Runs turns with one SDK. Provisional until the Codex driver exists. */
export interface AgentDriver {
  /**
   * Runs the turn and gives its events, the final one last; the signal asks it to stop. The turn
   * is over once the iteration ends: nothing may then use the folder or the session any more.
   */
  runTurn(turn: DriverTurn, signal: AbortSignal): AsyncIterable<AgentEvent>;
}
