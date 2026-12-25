import { randomUUID } from "node:crypto";

import {
  type AgentEvent,
  AgentEventKind,
  log,
  type Question,
  QuestionOutcome,
  type QuestionReply,
} from "@jbwittner/shepod-common";

import { NO_TIME_LIMIT, type QuestionTimeout } from "../config/config.ts";
import { describeError } from "./describe-error.ts";

/** Milliseconds in the unit of the waiting time. */
const MS_PER_SECOND = 1_000;

/** How a question ended, for the driver that asked it; the reply is there only when answered. */
export type QuestionResult =
  | { outcome: typeof QuestionOutcome.answered; reply: QuestionReply }
  | { outcome: typeof QuestionOutcome.timedOut }
  | { outcome: typeof QuestionOutcome.cancelled };

/** Gives the user's reply to the model: the question is answered once it resolves, cancelled if it rejects. */
export type ReplyDelivery = (reply: QuestionReply) => Promise<void>;

/** Questions asked together, until they are closed. */
type PendingQuestion = {
  questionId: string;
  questions: Question[];
  /** Aborted by the driver when it no longer needs the reply. */
  signal: AbortSignal;
  /** Undefined when the driver delivers the reply after the end of the question. */
  deliver: ReplyDelivery | undefined;
  /** True once a reply came and is being delivered: no other one is taken. */
  isDelivering: boolean;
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
   * Asks these questions once those before are closed; cancelled when aborted, when the desk is closed,
   * or when `deliver`, if given, rejects. Rejects when they cannot be reported.
   */
  ask(
    questions: Question[],
    signal: AbortSignal,
    deliver?: ReplyDelivery,
  ): Promise<QuestionResult> {
    const pending: PendingQuestion = {
      questionId: randomUUID(),
      questions,
      signal,
      deliver,
      isDelivering: false,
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

  /** Gives the user's reply to the open question; ignored when it names another one, or comes second. */
  answer(questionId: string, reply: QuestionReply): void {
    const open = this.#open;
    const isExpected = open?.questionId === questionId && !open.isDelivering;
    if (open !== undefined && isExpected) {
      if (open.deliver === undefined) {
        this.#closeOpen(open, { outcome: QuestionOutcome.answered, reply });
      } else {
        open.isDelivering = true;
        // The user answered in time, however long the delivery takes.
        clearTimeout(open.timer);
        void this.#deliver(open, open.deliver, reply);
      }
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

  /** Starts the wait of this question and reports it; rejects it when the report is refused. */
  #openQuestion(pending: PendingQuestion): void {
    const { questionId, questions } = pending;
    const asked: AgentEvent = { kind: AgentEventKind.questionAsked, questionId, questions };
    const timeout = this.#timeout;
    // Open before the report, which may call the desk back: to close it, abort or ask again.
    this.#open = pending;
    if (timeout !== NO_TIME_LIMIT) {
      asked.timeoutSeconds = timeout;
      pending.timer = setTimeout(() => {
        if (this.#open === pending) {
          this.#closeOpen(pending, { outcome: QuestionOutcome.timedOut });
        }
      }, timeout * MS_PER_SECOND);
    }
    try {
      this.#report(asked);
    } catch (error: unknown) {
      // Given to the driver that asked: thrown here, it would reach whoever closed the previous one.
      if (this.#open === pending) {
        this.#open = undefined;
        this.#release(pending);
      }
      pending.result.reject(error);
    }
  }

  /** Delivers this reply, then closes the question as it went, unless it was closed meanwhile. */
  async #deliver(
    open: PendingQuestion,
    deliver: ReplyDelivery,
    reply: QuestionReply,
  ): Promise<void> {
    let result: QuestionResult = { outcome: QuestionOutcome.answered, reply };
    let failure: string | undefined;
    try {
      await deliver(reply);
    } catch (error: unknown) {
      failure = describeError(error).name;
      result = { outcome: QuestionOutcome.cancelled };
    }
    if (this.#open === open) {
      if (failure !== undefined) {
        const { questionId } = open;
        // Without its message, which may quote the reply.
        log("warn", "a reply could not be delivered", { questionId, error: failure });
      }
      this.#closeOpen(open, result);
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

  /** Reports how the open question ended, tells its driver even if that fails, then opens the next one. */
  #closeOpen(open: PendingQuestion, result: QuestionResult): void {
    const { questionId } = open;
    this.#open = undefined;
    // Before the report, which could abort the signal: the driver must get the result reported.
    this.#release(open);
    try {
      this.#report({ kind: AgentEventKind.questionClosed, questionId, ...result });
    } catch (error: unknown) {
      // Never thrown: a timer or an abort cannot handle it.
      const { name } = describeError(error);
      log("error", "the end of a question could not be reported", { questionId, error: name });
    }
    this.#settle(open, result);
    this.#openNext();
  }

  /** Gives the driver the result of this question, and leaves neither a timer nor a listener. */
  #settle(pending: PendingQuestion, result: QuestionResult): void {
    this.#release(pending);
    pending.result.resolve(result);
  }

  /** Stops the wait of this question, and no longer listens to its signal. */
  #release(pending: PendingQuestion): void {
    clearTimeout(pending.timer);
    pending.signal.removeEventListener("abort", pending.onAbort);
  }
}
