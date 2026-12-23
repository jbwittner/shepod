import { randomUUID } from "node:crypto";

import {
  type AgentEvent,
  AgentEventKind,
  type Question,
  QuestionOutcome,
  type QuestionReply,
} from "@jbwittner/shepod-common";

import { NO_TIME_LIMIT, type QuestionTimeout } from "../config/config.ts";

/** Milliseconds in the unit of the waiting time. */
const MS_PER_SECOND = 1_000;

/** How a question ended, for the driver that asked it; the reply is there only when answered. */
export type QuestionResult =
  | { outcome: typeof QuestionOutcome.answered; reply: QuestionReply }
  | { outcome: typeof QuestionOutcome.timedOut }
  | { outcome: typeof QuestionOutcome.cancelled };

/** Questions asked together, until they are closed. */
type PendingQuestion = {
  questionId: string;
  questions: Question[];
  /** Aborted by the driver when it no longer needs the reply. */
  signal: AbortSignal;
  /** Cancels these questions; listens to the signal until they are closed. */
  onAbort: () => void;
  /** The end of the wait; undefined until they are asked, or without a limit. */
  timer: NodeJS.Timeout | undefined;
  result: PromiseWithResolvers<QuestionResult>;
};

/**
 * Asks the user the questions of one turn, one at a time, and waits for each reply in a limited
 * time. The end of a question is always reported before the driver knows it.
 */
export class QuestionDesk {
  readonly #timeout: QuestionTimeout;
  readonly #report: (event: AgentEvent) => void;
  /** The question the user can answer. */
  #open: PendingQuestion | undefined;
  /** Those asked meanwhile, in order. */
  #waiting: PendingQuestion[] = [];
  #isClosed = false;

  /** A desk whose questions wait this long, in seconds, and which reports what happens to them. */
  constructor(timeout: QuestionTimeout, report: (event: AgentEvent) => void) {
    this.#timeout = timeout;
    this.#report = report;
  }

  /**
   * Asks these questions together, once those before are closed; cancelled when the signal is aborted
   * or the desk closed. Rejects when they cannot be reported, as when the contract refuses them.
   */
  ask(questions: Question[], signal: AbortSignal): Promise<QuestionResult> {
    const pending: PendingQuestion = {
      questionId: randomUUID(),
      questions,
      signal,
      onAbort: () => {
        this.#cancel(pending);
      },
      timer: undefined,
      result: Promise.withResolvers<QuestionResult>(),
    };
    if (this.#isClosed || signal.aborted) {
      pending.result.resolve({ outcome: QuestionOutcome.cancelled });
    } else {
      signal.addEventListener("abort", pending.onAbort);
      this.#waiting.push(pending);
      this.#openNext();
    }
    return pending.result.promise;
  }

  /** Gives the user's reply to the open question; ignored when it names another one. */
  answer(questionId: string, reply: QuestionReply): void {
    const open = this.#open;
    if (open !== undefined && open.questionId === questionId) {
      this.#closeOpen(open, { outcome: QuestionOutcome.answered, reply });
    }
  }

  /** Cancels every question, now and from now on; only the open one is reported. */
  close(): void {
    this.#isClosed = true;
    const waiting = this.#waiting;
    // Emptied first, so that closing the open question opens no other.
    this.#waiting = [];
    if (this.#open !== undefined) {
      this.#closeOpen(this.#open, { outcome: QuestionOutcome.cancelled });
    }
    for (const pending of waiting) {
      this.#settle(pending, { outcome: QuestionOutcome.cancelled });
    }
  }

  /** Opens the first question that waits and can be reported, unless one is already open. */
  #openNext(): void {
    while (this.#open === undefined && this.#waiting.length > 0) {
      const next = this.#waiting.shift();
      if (next !== undefined) {
        if (next.signal.aborted) {
          // The same signal may have closed the previous question, before reaching this one.
          this.#settle(next, { outcome: QuestionOutcome.cancelled });
        } else {
          this.#openQuestion(next);
        }
      }
    }
  }

  /** Reports this question and starts its wait; rejects it when the report is refused. */
  #openQuestion(pending: PendingQuestion): void {
    const { questionId, questions } = pending;
    const asked: AgentEvent = { kind: AgentEventKind.questionAsked, questionId, questions };
    const timeout = this.#timeout;
    if (timeout !== NO_TIME_LIMIT) {
      asked.timeoutSeconds = timeout;
    }
    try {
      this.#report(asked);
      this.#open = pending;
      if (timeout !== NO_TIME_LIMIT) {
        pending.timer = setTimeout(() => {
          this.#closeOpen(pending, { outcome: QuestionOutcome.timedOut });
        }, timeout * MS_PER_SECOND);
      }
    } catch (error: unknown) {
      // Given to the driver that asked: thrown here, it would reach whoever closed the previous one.
      pending.signal.removeEventListener("abort", pending.onAbort);
      pending.result.reject(error);
    }
  }

  /** Cancels this question, whether it is open or waits. */
  #cancel(pending: PendingQuestion): void {
    if (this.#open === pending) {
      this.#closeOpen(pending, { outcome: QuestionOutcome.cancelled });
    } else {
      this.#waiting = this.#waiting.filter((other) => other !== pending);
      this.#settle(pending, { outcome: QuestionOutcome.cancelled });
    }
  }

  /** Reports how the open question ended, tells its driver, then opens the next one. */
  #closeOpen(open: PendingQuestion, result: QuestionResult): void {
    this.#open = undefined;
    this.#report({
      kind: AgentEventKind.questionClosed,
      questionId: open.questionId,
      ...result,
    });
    this.#settle(open, result);
    this.#openNext();
  }

  /** Gives the driver the result of this question, and leaves neither a timer nor a listener. */
  #settle(pending: PendingQuestion, result: QuestionResult): void {
    clearTimeout(pending.timer);
    pending.signal.removeEventListener("abort", pending.onAbort);
    pending.result.resolve(result);
  }
}
