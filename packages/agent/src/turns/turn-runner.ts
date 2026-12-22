import { mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  type AgentEvent,
  AgentEventKind,
  isFinalEvent,
  log,
  MessageType,
  type TurnEvent,
  type TurnStart,
} from "@jbwittner/shepod-common";

import type { AgentDriver, DriverTurn } from "./agent-driver.ts";
import { fitEvent } from "./fit-event.ts";
import { removeProfileFolder, writeProfileFolder } from "./profile-folder.ts";

/** Folder of the agent's home that holds one folder per conversation. */
const SESSIONS_FOLDER = "sessions";

/**
 * Longest wait for a driver to end once asked to stop, or once it gave its final event. Longer
 * than the 5 s after which a driver itself kills what does not stop.
 */
const DRIVER_END_TIMEOUT_MS = 10_000;

/** What the user reads when a driver ends without saying how the turn ended. */
const NO_FINAL_EVENT_MESSAGE = "The agent ended the turn without finishing its answer.";

/** What the user reads when a driver gives something that is not an event of the contract. */
const MALFORMED_EVENT_MESSAGE = "The agent gave an event that cannot be read.";

/** What the runner needs: who runs the turns, where, what the agent lacks, and where events go. */
export type TurnRunnerOptions = {
  driver: AgentDriver;
  /** The agent's disk: each conversation has its folder in it. */
  home: string;
  /** Names of what the agent misses to work, read before each turn; empty when ready. */
  missing: () => string[];
  /** Sends an event to the core; it must not throw, even when the connection is closed. */
  send: (event: TurnEvent) => void;
};

/** A turn the core gave, until its driver has ended or was given up. */
type Turn = {
  start: TurnStart;
  /** Aborted to ask the driver to stop. */
  controller: AbortController;
  /** False while the turn waits for the previous one of its conversation. */
  isDriverStarted: boolean;
  /** True once its final event is sent, or its connection lost: nothing more is sent. */
  hasEnded: boolean;
  timer: NodeJS.Timeout | undefined;
  /** True once the driver took too long to end: the conversation goes on without it. */
  isGivenUp: boolean;
  /** Resolved when the driver is given up. */
  givenUp: PromiseWithResolvers<undefined>;
};

/**
 * Runs the turns through a driver, one at a time in each conversation: they share a folder and a
 * session. Each turn gives exactly one final event, the last, unless its connection is lost.
 */
export class TurnRunner {
  readonly #options: TurnRunnerOptions;
  readonly #turns = new Map<string, Turn>();
  /** The run of the last turn of each conversation, which resolves after all those before it. */
  readonly #lastRuns = new Map<string, Promise<void>>();

  /** A runner that waits for its first turn. */
  constructor(options: TurnRunnerOptions) {
    this.#options = options;
  }

  /** Runs this turn once the previous driver of its conversation has ended; ignored if already given. */
  start(start: TurnStart): void {
    const { conversationId, turnId } = start;
    if (this.#turns.has(turnId)) {
      log("warn", "a turn given twice is ignored", { turnId });
    } else {
      const turn: Turn = {
        start,
        controller: new AbortController(),
        isDriverStarted: false,
        hasEnded: false,
        timer: undefined,
        isGivenUp: false,
        givenUp: Promise.withResolvers<undefined>(),
      };
      this.#turns.set(turnId, turn);
      const run = this.#run(turn, this.#lastRuns.get(conversationId));
      this.#lastRuns.set(conversationId, run);
      void run.then(() => {
        const isLastRun = this.#lastRuns.get(conversationId) === run;
        if (isLastRun) {
          this.#lastRuns.delete(conversationId);
        }
      });
    }
  }

  /** Stops this turn: at once if it waits, otherwise when its driver ends. Ignored if unknown or ended. */
  stop(turnId: string): void {
    const turn = this.#turns.get(turnId);
    if (turn !== undefined && !turn.hasEnded) {
      if (turn.isDriverStarted) {
        this.#abort(turn);
      } else {
        this.#report(turn, { kind: AgentEventKind.stopped });
      }
    }
  }

  /**
   * Stops every turn and sends nothing more about them, when the connection is lost or the agent
   * shuts down. Resolves once every driver has ended or was given up; never rejects.
   */
  async stopAll(): Promise<void> {
    for (const turn of this.#turns.values()) {
      turn.hasEnded = true;
      if (turn.isDriverStarted) {
        this.#abort(turn);
      }
    }
    await Promise.all(this.#lastRuns.values());
  }

  /** Runs the turn after this previous run, unless it ended while waiting; never rejects. */
  async #run(turn: Turn, previousRun: Promise<void> | undefined): Promise<void> {
    const { turnId } = turn.start;
    await previousRun;
    if (!turn.hasEnded) {
      turn.isDriverStarted = true;
      try {
        await Promise.race([this.#drive(turn), turn.givenUp.promise]);
      } catch (error: unknown) {
        // The next turns of the conversation wait for this run: it must end well whatever happens.
        log("error", "a turn could not be ended", { turnId, error: describeError(error).name });
      }
      clearTimeout(turn.timer);
    }
    this.#turns.delete(turnId);
  }

  /** Follows the driver until it ends, then ends the turn if the driver did not. */
  async #drive(turn: Turn): Promise<void> {
    const { conversationId, turnId, text, hasHistory, configuration } = turn.start;
    const { home } = this.#options;
    const { signal } = turn.controller;
    let failure = NO_FINAL_EVENT_MESSAGE;
    try {
      const missing = this.#options.missing();
      if (missing.length > 0) {
        failure = `The agent is not ready, it misses: ${missing.join(", ")}.`;
      } else {
        const folder = join(home, SESSIONS_FOLDER, conversationId);
        mkdirSync(folder, { recursive: true });
        const driverTurn: DriverTurn = { conversationId, text, hasHistory, folder };
        if (configuration !== undefined) {
          const { settings, soul, files } = configuration;
          const profileFolder = writeProfileFolder(home, conversationId, files);
          driverTurn.profile = { settings, soul, folder: profileFolder };
        }
        for await (const event of this.#options.driver.runTurn(driverTurn, signal)) {
          if (turn.isGivenUp) {
            // Leaving the loop closes the driver's iterator.
            break;
          }
          this.#receive(turn, event);
        }
      }
    } catch (error: unknown) {
      const { name, message } = describeError(error);
      failure = message;
      // The message goes to the user only: it may quote the conversation.
      if (signal.aborted) {
        log("info", "a driver ended with an error once asked to stop", { turnId, error: name });
      } else {
        log("error", "a driver failed", { turnId, error: name });
      }
    }
    // Once given up, the folder belongs to the next turn of the conversation.
    if (configuration !== undefined && !turn.isGivenUp) {
      this.#removeProfile(turn);
    }
    this.#end(turn, failure);
  }

  /** Removes the profile of a turn that is over; a failure is only logged, since the next turn removes it too. */
  #removeProfile(turn: Turn): void {
    const { conversationId, turnId } = turn.start;
    try {
      removeProfileFolder(this.#options.home, conversationId);
    } catch (error: unknown) {
      log("warn", "a profile was not removed", { turnId, error: describeError(error).name });
    }
  }

  /** Reports what the driver gave; something malformed ends the turn and stops the driver. */
  #receive(turn: Turn, event: AgentEvent): void {
    try {
      this.#report(turn, event);
    } catch (error: unknown) {
      // Handled here: an error thrown in the loop would wait for the driver to close, without limit.
      const { name } = describeError(error);
      log("error", "a driver's event was refused", { turnId: turn.start.turnId, error: name });
      this.#end(turn, MALFORMED_EVENT_MESSAGE);
      this.#abort(turn);
    }
  }

  /** Ends the turn, if it has not ended: as stopped when that was asked, otherwise failed with this message. */
  #end(turn: Turn, failure: string): void {
    if (turn.controller.signal.aborted) {
      this.#report(turn, { kind: AgentEventKind.stopped });
    } else {
      this.#report(turn, { kind: AgentEventKind.failed, message: failure });
    }
  }

  /** Sends this event as the contract wants it, unless the turn has ended; a final one ends it. */
  #report(turn: Turn, event: AgentEvent): void {
    if (!turn.hasEnded) {
      // First, since it throws on a malformed event: the turn can then still end as failed.
      const fittedEvents = fitEvent(event);
      if (isFinalEvent(event)) {
        turn.hasEnded = true;
        const isDriverFreeToGoOn = turn.isDriverStarted && !turn.controller.signal.aborted;
        if (isDriverFreeToGoOn) {
          // The next turn waits for the driver's end: one that hangs must not block it for ever.
          this.#limitTime(turn);
        }
      }
      for (const fitted of fittedEvents) {
        this.#options.send({
          type: MessageType.turnEvent,
          turnId: turn.start.turnId,
          event: fitted,
        });
      }
    }
  }

  /** Asks the driver to stop, in a limited time; asking again gives it no more time. */
  #abort(turn: Turn): void {
    if (!turn.controller.signal.aborted) {
      this.#limitTime(turn);
      turn.controller.abort();
    }
  }

  /** Gives the driver a limited time to end: past it, it is asked to stop, or given up if it already was. */
  #limitTime(turn: Turn): void {
    clearTimeout(turn.timer);
    turn.timer = setTimeout(() => {
      if (turn.controller.signal.aborted) {
        const { conversationId, turnId } = turn.start;
        log("error", "a driver did not end in time, given up", { conversationId, turnId });
        this.#report(turn, { kind: AgentEventKind.stopped });
        turn.isGivenUp = true;
        turn.givenUp.resolve(undefined);
      } else {
        this.#abort(turn);
      }
    }, DRIVER_END_TIMEOUT_MS);
  }
}

/** The name and message of what a driver threw; an empty message when it gives none that can be read. */
function describeError(error: unknown): { name: string; message: string } {
  const description = { name: typeof error as string, message: "" };
  try {
    if (error instanceof Error) {
      // Read as unknown: nothing makes an error's fields texts once running.
      const fields: { name: unknown; message: unknown } = error;
      const name = fields.name;
      if (typeof name === "string") {
        description.name = name;
      }
      const message = fields.message;
      if (typeof message === "string") {
        description.message = message;
      }
    }
  } catch {
    // Reading the error failed too: what was read so far describes it.
  }
  return description;
}
