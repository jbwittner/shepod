import type {
  AgentEvent,
  AgentSettings,
  Question,
  Subagent,
  TurnAttachment,
} from "@jbwittner/shepod-common";

import type { QuestionResult, ReplyDelivery } from "./question-desk.ts";

/** What a configuration imposes on a turn. */
export type DriverRules = {
  settings: AgentSettings;
  /** The content of SOUL.md; undefined when there is none. */
  soul: string | undefined;
  subagents: readonly Subagent[];
};

/** What an agent's profile asks for during a turn. */
export type DriverProfile = DriverRules & {
  /** Holds the skills and the files of the sub-agents, on the agent's disk. */
  folder: string;
};

/** A file of the message, once it is on the agent's disk. */
export type ReceivedAttachment = Pick<TurnAttachment, "mediaType" | "size" | "width" | "height"> & {
  /** Where the agent put it: the name that it ends with holds nothing but safe characters. */
  path: string;
};

/** Puts the files of a message on the agent's disk. */
export interface AttachmentSource {
  /** Gives where these files are; rejects with words for the user, or once this signal is aborted. */
  receive(
    conversationId: string,
    attachments: readonly TurnAttachment[],
    signal: AbortSignal,
  ): Promise<ReceivedAttachment[]>;
}

/** What a driver needs to run one turn. */
export type DriverTurn = {
  conversationId: string;
  /** What the user wrote. */
  text: string;
  /** The files attached to it, which the driver shows or names to the model; absent without any. */
  attachments?: readonly ReceivedAttachment[];
  /** The model that answers: the one chosen for the message, or the agent's default one. */
  model: string;
  /** True when an earlier turn completed, so the driver should find a session to resume. */
  hasHistory: boolean;
  /** The conversation's own folder, which exists already. */
  folder: string;
  /** Absent when no repository configures the agents: the SDK's own settings apply. */
  profile?: DriverProfile;
  /**
   * Asks at once, before any event not yet given, and waits for the reply, the end of the time or the
   * abort. `deliver` gives the reply to the model before it counts as taken. Absent if never asking.
   */
  ask?: (
    questions: Question[],
    signal: AbortSignal,
    deliver?: ReplyDelivery,
  ) => Promise<QuestionResult>;
};

/** Runs turns with one SDK, or one program of a provider. */
export interface AgentDriver {
  /**
   * Runs the turn and gives its events, the final one last; the signal asks it to stop. The turn
   * is over once the iteration ends: nothing may then use the folder or the session any more.
   */
  runTurn(turn: DriverTurn, signal: AbortSignal): AsyncIterable<AgentEvent>;

  /**
   * Stops the turns in progress and waits for their end, when the agent shuts down; no turn runs
   * afterwards. A second call is harmless.
   */
  close(): Promise<void>;
}
