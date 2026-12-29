import { mkdirSync } from "node:fs";

import {
  type AgentEvent,
  AgentEventKind,
  isFinalEvent,
  log,
  MessageType,
  type QuestionAnswer,
  type TurnStart,
} from "@jbwittner/shepod-common";

import { NO_QUESTION, type QuestionTimeout } from "../config/config.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import type { AgentDriver, AttachmentSource, DriverRules, DriverTurn } from "./agent-driver.ts";
import { conversationFolder } from "./conversation-folder.ts";
import { describeError } from "./describe-error.ts";
import { fitEvent } from "./fit-event.ts";
import { QuestionDesk } from "./question-desk.ts";
import { SubagentSteps } from "./subagent-steps.ts";
import type { TurnReport } from "./turn-outbox.ts";

/**
 * Longest wait for a driver to end once asked to stop, or once it gave its final event. Longer
 * than the 5 s after which a driver itself kills what does not stop.
 */
const DRIVER_END_TIMEOUT_MS = 10_000;

/** What the user reads when a driver ends without saying how the turn ended. */
const NO_FINAL_EVENT_MESSAGE = "The agent ended the turn without finishing its answer.";

/** What the user reads when a driver gives something that is not an event of the contract. */
const MALFORMED_EVENT_MESSAGE = "The agent gave an event that cannot be read.";

/** What the user reads when a driver throws, which none should: the error's own words may hold a token. */
const DRIVER_ERROR_MESSAGE = "The agent failed on an unexpected error: its logs name it.";

/** What the user reads when neither the turn nor the agent names a model: none is chosen in silence. */
const NO_MODEL_MESSAGE = "No model was chosen, and the agent has no default one.";

/** What the runner needs: who runs the turns, where, what the agent lacks, and where events go. */
export type TurnRunnerOptions = {
  driver: AgentDriver;
  /** The agent's disk: each conversation has its folder in it. */
  home: string;
  /** Gives the installed profile to the turns that name a configuration. */
  profiles: ProfileStore;
  /** Receives the files of a message, before its driver starts. */
  attachments: AttachmentSource;
  /** What the agent misses to work, or must remove, read before each turn; empty when ready. */
  missing: () => string[];
  /** How long a question waits for the user, in seconds; with 0, the drivers cannot ask. */
  questionTimeout: QuestionTimeout;
  /** The model of the turns that name none; without it, they fail. */
  model: string | undefined;
  /** Takes what a turn reports, for the core; it must not throw. */
  send: (report: TurnReport) => void;
};

/** A turn the core gave, until its driver has ended or was given up. */
type Turn = {
  start: TurnStart;
  /**
   * The settings and SOUL.md of the configuration the turn names, kept while it waits; undefined when
   * it names none. Not its skills nor its sub-agents: the turn gets the newest ones installed.
   */
  rules: DriverRules | undefined;
  /** Aborted to ask the driver to stop. */
  controller: AbortController;
  /** Holds the questions of its driver; closed as soon as the turn ends or is asked to stop. */
  desk: QuestionDesk;
  /** Bounds what its sub-agents give. */
  subagentSteps: SubagentSteps;
  /** False while the turn waits for the previous one of its conversation. */
  isDriverStarted: boolean;
  /** True once its final event is sent, or stopAll() called: nothing more is sent. */
  hasEnded: boolean;
  timer: NodeJS.Timeout | undefined;
  /** True once the driver took too long to end: the conversation goes on without it. */
  isGivenUp: boolean;
  /** Resolved when the driver is given up. */
  givenUp: PromiseWithResolvers<undefined>;
};

/**
 * Runs the turns through a driver, one at a time in each conversation: they share a folder and a
 * session. Each turn gives exactly one final event, the last, unless stopAll() ends it.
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
    const { conversationId, turnId, configurationId } = start;
    if (this.#turns.has(turnId)) {
      log("warn", "a turn given twice is ignored", { turnId });
    } else {
      // Now: a newer configuration may come while the turn waits, and lift a restriction. Its files
      // are used all the same: the disk holds those of one configuration only.
      let rules: DriverRules | undefined;
      if (configurationId !== undefined) {
        rules = this.#options.profiles.rules;
      }
      const turn: Turn = {
        start,
        rules,
        controller: new AbortController(),
        desk: new QuestionDesk(this.#options.questionTimeout, (event) => {
          this.#report(turn, event);
        }),
        subagentSteps: new SubagentSteps(),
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

  /** Gives the user's reply to the question of this turn; ignored if the turn or the question is over. */
  answer(message: QuestionAnswer): void {
    const turn = this.#turns.get(message.turnId);
    if (turn !== undefined) {
      turn.desk.answer(message.questionId, message.reply);
    }
  }

  /**
   * Stops every turn and sends nothing more about them, when the core is away for too long or the agent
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

  /**
   * Stops the turns of this conversation. Resolves once nothing runs in its folder any more, or was
   * given up; never rejects.
   */
  async endConversation(conversationId: string): Promise<void> {
    for (const { start } of this.#turns.values()) {
      if (start.conversationId === conversationId) {
        this.stop(start.turnId);
      }
    }
    await this.#lastRuns.get(conversationId);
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
    const { conversationId, turnId, text, hasHistory, configurationId, attachments } = turn.start;
    const { home, profiles, questionTimeout } = this.#options;
    const { signal } = turn.controller;
    let failure = NO_FINAL_EVENT_MESSAGE;
    let isDriverCalled = false;
    try {
      const missing = this.#options.missing();
      if (missing.length > 0) {
        failure = `The agent is not ready, to correct: ${missing.join(", ")}.`;
      } else {
        const model = turn.start.model ?? this.#options.model;
        if (model === undefined) {
          throw new Error(NO_MODEL_MESSAGE);
        }
        const folder = conversationFolder(home, conversationId);
        mkdirSync(folder, { recursive: true });
        const driverTurn: DriverTurn = { conversationId, text, model, hasHistory, folder };
        if (attachments !== undefined) {
          // First, since it may take long: the turn gets the profile installed once it is over.
          const source = this.#options.attachments;
          driverTurn.attachments = await source.receive(conversationId, attachments, signal);
          signal.throwIfAborted();
        }
        if (configurationId !== undefined) {
          if (turn.rules === undefined) {
            throw new Error("The agent has received no configuration.");
          }
          driverTurn.profile = { ...turn.rules, folder: profiles.prepare() };
        }
        if (questionTimeout !== NO_QUESTION) {
          driverTurn.ask = (questions, askSignal, deliver) =>
            turn.desk.ask(questions, askSignal, deliver);
        }
        isDriverCalled = true;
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
      // Before the driver, the words are those of the runner or of the profile, for the user to read.
      failure = isDriverCalled ? DRIVER_ERROR_MESSAGE : message;
      // Without its message, which may quote the conversation.
      if (signal.aborted) {
        log("info", "a driver ended with an error once asked to stop", { turnId, error: name });
      } else {
        log("error", "a driver failed", { turnId, error: name });
      }
    }
    this.#end(turn, failure);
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
      const fittedEvents = fitEvent(event).flatMap((fitted) => turn.subagentSteps.limit(fitted));
      if (isFinalEvent(event)) {
        // Before the turn ends, since the end of an open question is sent too.
        turn.desk.close();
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
      // In this order: the driver must know of the stop before its question is cancelled.
      turn.controller.abort();
      turn.desk.close();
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
