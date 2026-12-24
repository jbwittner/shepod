import { type AgentEvent, log, QuestionOutcome } from "@jbwittner/shepod-common";

import type { DriverTurn } from "../turns/agent-driver.ts";
import { describeError } from "../turns/describe-error.ts";
import { answerText, type CodexQuestion } from "./codex-questions.ts";
import { waitAtMost } from "./wait-at-most.ts";
import { whenAborted } from "./when-aborted.ts";

/** What Codex reads when nobody answers its question. */
const UNANSWERED_MESSAGE = "Nobody answered. Decide by yourself, and say what you chose.";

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
};

/** A question whose card is open, or waits for the one before. */
type OpenQuestion = {
  /** Aborted to cancel it. */
  controller: AbortController;
  /** True once Codex is being given the reply. */
  isDelivering: boolean;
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
   * Opens the card of this question, and gives Codex the reply. Returns the question as a text instead
   * when no card can open now: another one is open, the agent never asks, or the turn is over.
   */
  show(question: CodexQuestion): AgentEvent[] {
    const { ask, stop } = this.#options;
    let events: AgentEvent[] = [];
    if (this.#isClosed || stop.aborted) {
      events = question.text;
    } else if (ask === undefined) {
      events = question.text;
      void this.#letDecide();
    } else {
      const mustWait = this.#open.size > 0;
      if (mustWait) {
        events = question.text;
      }
      void this.#follow(question, ask, mustWait);
    }
    return events;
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
      closed: Promise.withResolvers<undefined>(),
    };
    this.#open.add(open);
    let isUnanswered: boolean;
    try {
      const result = await ask(questions, open.controller.signal, async (reply) => {
        open.isDelivering = true;
        await this.#options.steer(answerText(item, reply));
      });
      isUnanswered = result.outcome === QuestionOutcome.timedOut;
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
    if (isUnanswered) {
      await this.#letDecide();
    }
  }

  /** Tells Codex that nobody answered; its refusal changes nothing. Never rejects. */
  async #letDecide(): Promise<void> {
    try {
      await this.#options.steer(UNANSWERED_MESSAGE);
    } catch (error: unknown) {
      // Without the words of Codex, which may quote the conversation.
      const { name } = describeError(error);
      log("info", "codex was not told that nobody answered", { error: name });
    }
  }
}
