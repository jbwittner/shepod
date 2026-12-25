import { type AgentEvent, log, QuestionOutcome } from "@jbwittner/shepod-common";

import type { DriverTurn } from "../turns/agent-driver.ts";
import { describeError } from "../turns/describe-error.ts";
import { waitAtMost } from "../turns/wait-at-most.ts";
import {
  answerText,
  type CodexQuestion,
  type CodexQuestionItem,
  unansweredText,
} from "./codex-questions.ts";
import { whenAborted } from "./when-aborted.ts";

/** How long Codex may take, once the turn is over, to say whether it took the last reply. */
const LAST_REPLY_TIMEOUT_MS = 3_000;

/** What the questions of a turn need. */
export type CodexTurnQuestionsOptions = {
  /** Shows a card and waits for the user; undefined when the agent never asks. */
  ask: DriverTurn["ask"];
  /** Gives a text to the turn in progress; rejects when Codex did not take it. */
  steer: (text: string) => Promise<void>;
  /** Gives events to who reads the turn. */
  give: (events: AgentEvent[]) => void;
  /** Aborted when the turn is asked to stop. */
  stop: AbortSignal;
  /** False once Codex has ended the turn, or has itself ended. */
  isRunning: () => boolean;
};

/** A question whose card is open, or waits for the one before. */
type OpenQuestion = {
  /** Aborted to cancel it. */
  controller: AbortController;
  /** True once Codex is being given the reply. */
  isDelivering: boolean;
  /** True once Codex did not take the reply. */
  isReplyLost: boolean;
  /** Resolved once its end was reported. */
  closed: PromiseWithResolvers<undefined>;
};

/** The questions of one turn of Codex, which goes on while they are open. */
export class CodexTurnQuestions {
  readonly #options: CodexTurnQuestionsOptions;
  /** In the order in which they were asked. */
  readonly #open = new Set<OpenQuestion>();
  #isClosed = false;

  /** The questions of a turn that has asked none yet. */
  constructor(options: CodexTurnQuestionsOptions) {
    this.#options = options;
  }

  /**
   * Opens the card of this question, unless the turn is over or the agent never asks. Gives its text
   * before, when no card can open at once or when the card cuts it; nothing happens until it is read.
   */
  *show(question: CodexQuestion): Generator<AgentEvent, void> {
    const { ask } = this.#options;
    const canOpenNow = !this.#isOver() && ask !== undefined && this.#open.size === 0;
    const isTextShown = !canOpenNow || !question.isWhole;
    if (isTextShown) {
      yield* question.text;
    }
    // Again: the turn may have been stopped while the text was read.
    if (!this.#isOver()) {
      if (ask === undefined) {
        void this.#letDecide(question.item);
      } else {
        void this.#follow(question, ask, isTextShown);
      }
    }
  }

  /**
   * Cancels every question, when the turn is over. A reply that Codex was given waits for its verdict,
   * in a limited time, unless the turn is asked to stop. Never rejects.
   */
  async close(): Promise<void> {
    this.#isClosed = true;
    // The last one first: closing the one before would open its card.
    for (const { controller, isDelivering } of [...this.#open].reverse()) {
      if (!isDelivering) {
        controller.abort();
      }
    }
    for (const { controller, closed } of this.#open) {
      const end = Promise.race([closed.promise, whenAborted(this.#options.stop)]);
      await waitAtMost(end, LAST_REPLY_TIMEOUT_MS);
      controller.abort();
    }
  }

  /** Asks the user, and tells Codex the reply or the end of the wait. Never rejects. */
  async #follow(
    { item, questions, text }: CodexQuestion,
    ask: NonNullable<DriverTurn["ask"]>,
    isTextShown: boolean,
  ): Promise<void> {
    const open: OpenQuestion = {
      controller: new AbortController(),
      isDelivering: false,
      isReplyLost: false,
      closed: Promise.withResolvers<undefined>(),
    };
    this.#open.add(open);
    let isUnanswered: boolean;
    try {
      const result = await ask(questions, open.controller.signal, async (reply) => {
        open.isDelivering = true;
        try {
          await this.#options.steer(answerText(item, reply));
        } catch (error: unknown) {
          open.isReplyLost = true;
          throw error;
        }
      });
      isUnanswered = result.outcome === QuestionOutcome.timedOut || open.isReplyLost;
    } catch (error: unknown) {
      const { name } = describeError(error);
      log("warn", "a question of codex could not be asked", { error: name });
      isUnanswered = true;
      if (!isTextShown) {
        this.#options.give(text);
      }
    }
    this.#open.delete(open);
    open.closed.resolve(undefined);
    if (isUnanswered && !this.#isOver()) {
      await this.#letDecide(item);
    }
  }

  /** Tells whether the turn is over, or was asked to stop: Codex is then told nothing more. */
  #isOver(): boolean {
    const { stop, isRunning } = this.#options;
    return this.#isClosed || stop.aborted || !isRunning();
  }

  /** Tells Codex that it has no answer to this; its refusal changes nothing. Never rejects. */
  async #letDecide(item: CodexQuestionItem): Promise<void> {
    try {
      await this.#options.steer(unansweredText(item));
    } catch (error: unknown) {
      // Without the words of Codex, which may quote the conversation.
      const { name } = describeError(error);
      log("info", "codex was not told that nobody answered", { error: name });
    }
  }
}
