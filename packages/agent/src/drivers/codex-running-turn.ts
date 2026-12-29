import {
  type AgentEvent,
  AgentEventKind,
  cutText,
  FAILURE_MESSAGE_MAX_LENGTH,
  isFinalEvent,
  log,
} from "@jbwittner/shepod-common";
import { z } from "zod";

import type { DriverTurn } from "../turns/agent-driver.ts";
import { isShownImage, withAttachmentList } from "../turns/attachment-text.ts";
import { describeError } from "../turns/describe-error.ts";
import { waitAtMost } from "../turns/wait-at-most.ts";
import type { CodexEvents, CodexOutput } from "./codex-events.ts";
import { CodexNotification, CodexStatus } from "./codex-notification.ts";
import { CODEX_QUESTION } from "./codex-questions.ts";
import { CodexMethod, CodexRequestError, REQUEST_TIMEOUT_MS, waitForEnd } from "./codex-rpc.ts";
import type { CodexPass, CodexSession } from "./codex-session.ts";
import { CodexSubagents, type RunningSubagent } from "./codex-subagents.ts";
import { CodexTurnQuestions } from "./codex-turn-questions.ts";
import type { EventQueue, QueueEntry } from "./event-queue.ts";
import { STEPS_LIMIT_MESSAGE } from "./steps-limit-message.ts";
import { whenAborted } from "./when-aborted.ts";

/** How long Codex may take to end an interrupted turn, then to remove its commands: within the runner's 10 s. */
const INTERRUPTION_TIMEOUT_MS = 6_000;
const CLEAN_TIMEOUT_MS = 3_000;

/** The time between two looks at the sub-agents that are to stop, and at those that did not in time. */
const SUBAGENT_LOOK_MS = 50;
const LATE_SUBAGENT_LOOK_MS = 1_000;

/** How Codex refuses what is about a thread that it unloaded, whose commands ended with it. */
const UNLOADED_THREAD_WORDS = "thread not found";

/** How long Codex may only say that it tries again: it never ends such a turn by itself. */
const NETWORK_TIMEOUT_MS = 120_000;

/** What the user reads when a turn ends for a reason that is not in the words of Codex. */
const NETWORK_LOST_MESSAGE = "Codex lost the network.";
const CODEX_ENDED_MESSAGE = "Codex stopped, turn lost.";
const COMMAND_LEFT_MESSAGE = "A command of this turn may still run in the agent.";

/** What the user reads, as a paragraph of the answer, when the agent did not wait for a sub-agent. */
const SUBAGENT_STOPPED_TEXT = "\n\nA sub-agent was still working: Shepod stopped it with the turn.";

/** Longest reason given before COMMAND_LEFT_MESSAGE, with a period and a space between the two. */
const REASON_MAX_LENGTH = FAILURE_MESSAGE_MAX_LENGTH - COMMAND_LEFT_MESSAGE.length - 2;

/** The answer to the start of a turn. */
const TurnAnswerSchema = z.object({ turn: z.object({ id: z.string().min(1) }) });

/** The start or the end of a turn, as Codex notifies them. */
const TurnNotificationSchema = z.object({
  threadId: z.string(),
  turn: z.object({ id: z.string().min(1), status: z.string().nullish().catch(undefined) }),
});

/** What ends a sentence: the words of Codex may have none of these. */
const SENTENCE_END = /[.!?]$/;

/** A turn that has entered the session: its requests, its events as they come, and its end. */
export class RunningTurn {
  readonly #turn: DriverTurn;
  readonly #session: CodexSession;
  readonly #pass: CodexPass;
  readonly #events: CodexEvents;
  readonly #stop: AbortSignal;
  readonly #queue: EventQueue;
  readonly #questions: CodexTurnQuestions;
  #hasCodexEnded = false;
  /** Known from the answer of Codex or from its notifications, whichever comes first. */
  #turnId: string | undefined;
  /** The thread of the turn, once it is asked for. */
  #threadId: string | undefined;
  /** True once Codex said that the turn started: its answer to the request comes a little before. */
  #hasTurnStarted = false;
  readonly #turnStart = Promise.withResolvers<undefined>();
  /** The last interruption sent, and whether Codex accepted it. */
  #interruption: Promise<boolean> | undefined;
  /** True once Codex ended the turn, or refused to start it. */
  #hasTurnEnded = false;
  /** The last events of the turn, the final one included, once Codex has ended it. */
  #lastEvents: AgentEvent[] | undefined;
  readonly #turnEnd = Promise.withResolvers<undefined>();
  /** Runs while Codex only says that it tries again. */
  #networkTimer: NodeJS.Timeout | undefined;
  #isNetworkLost = false;
  readonly #networkLoss = Promise.withResolvers<undefined>();
  /** Resolves once the turn needs more steps than its profile allows. */
  readonly #stepLimit = Promise.withResolvers<undefined>();
  #over: Promise<void> = Promise.resolve();
  /** Codex stops no sub-agent with its agent, nor the commands that it left. */
  readonly #subagents = new CodexSubagents();
  /** The turns of sub-agents that Codex was asked to interrupt, but those that ended by themselves. */
  readonly #interruptedSubagents = new Set<string>();
  /** When the wait for the end of the sub-agents ends. */
  #subagentsDeadline = 0;

  /** A turn of which Codex knows nothing yet. */
  constructor(
    turn: DriverTurn,
    session: CodexSession,
    pass: CodexPass,
    events: CodexEvents,
    stop: AbortSignal,
    queue: EventQueue,
  ) {
    this.#turn = turn;
    this.#session = session;
    this.#pass = pass;
    this.#events = events;
    this.#stop = stop;
    this.#queue = queue;
    this.#questions = new CodexTurnQuestions({
      ask: turn.ask,
      steer: (text) => this.#steer(text),
      give: (events) => {
        this.give(events);
      },
      stop,
      isRunning: () => this.#isRunning(),
    });
    void pass.ended.then(() => {
      this.#hasCodexEnded = true;
    });
  }

  /** Gives these events to who reads the turn. */
  give(events: AgentEvent[]): void {
    this.#queue.push(events);
  }

  /**
   * Asks Codex for something before the turn runs, unless the turn was asked to stop. Throws the
   * refusal of Codex, or that Codex ended.
   */
  async ask<Answer>(method: string, params: unknown, schema: z.ZodType<Answer>): Promise<Answer> {
    this.#stop.throwIfAborted();
    return readAnswer(method, await this.#request(method, params, REQUEST_TIMEOUT_MS), schema);
  }

  /**
   * Runs the turn in this thread, and removes the commands that it left. Resolves to its last events,
   * the final one included, even if Codex has not ended it; throws when Codex did not start it.
   */
  async converse(threadId: string): Promise<AgentEvent[]> {
    this.#stop.throwIfAborted();
    this.#threadId = threadId;
    const { model, profile } = this.#turn;
    const input = messageInput(this.#turn, this.#session.takesImages(model));
    const params: Record<string, unknown> = { threadId, input, model };
    if (profile !== undefined) {
      params["effort"] = profile.settings.effort;
    }
    // Before the request: the first events may come before its answer.
    const unsubscribe = this.#pass.client.onNotification((method, notified) => {
      this.#watch(threadId, method, notified);
      this.#subagents.receive(method, notified);
      this.#receive(this.#events.receive(method, notified));
    });
    let lastEvents: AgentEvent[];
    try {
      const failure = await this.#startTurn(params);
      const turnId = this.#turnId;
      if (turnId === undefined) {
        lastEvents = this.#events.end(tellCommandLeft(this.#failUnlessStopped(failure)));
      } else {
        // Not the model that a resumed thread announces: it may be the one of the turn before.
        this.#receive(this.#events.begin({ threadId, turnId, model }));
        await Promise.race([
          this.#turnEnd.promise,
          this.#pass.ended,
          this.#networkLoss.promise,
          this.#stepLimit.promise,
          whenAborted(this.#stop),
        ]);
        // At the same time as the rest, which must not wait for the verdict of Codex on a reply.
        const closing = this.#questions.close();
        this.#subagentsDeadline = Date.now() + INTERRUPTION_TIMEOUT_MS;
        await Promise.all([this.#interrupt(threadId), this.#stopSubagents(threadId)]);
        // Again: the agent may have started one until its own end.
        await this.#stopSubagents(threadId);
        lastEvents = await this.#finish(threadId);
        await closing;
      }
    } finally {
      clearTimeout(this.#networkTimer);
      this.#over = this.#followToEnd(threadId).finally(unsubscribe);
    }
    return lastEvents;
  }

  /**
   * Resolves once Codex cannot run this turn any more, which may be long after its final event: until
   * then, Codex would add a new message to this turn instead of starting another.
   */
  waitUntilOver(): Promise<void> {
    return this.#over;
  }

  /**
   * Resolves to true once Codex runs the turn, or to false if it ended before. Until then, Codex
   * refuses what is about its active turn, such as an interruption, even if the turn has an id.
   */
  async waitUntilStarted(): Promise<boolean> {
    await Promise.race([this.#turnStart.promise, this.#turnEnd.promise, this.#pass.ended]);
    return this.#hasTurnStarted && this.#isRunning();
  }

  /**
   * Starts the turn: its id is then known, unless Codex may still start it, which gives the reason.
   * Throws when Codex did not start it.
   */
  async #startTurn(params: unknown): Promise<string> {
    let failure = `codex did not answer ${CodexMethod.startTurn} in ${REQUEST_TIMEOUT_MS} ms`;
    try {
      // The answer is read even when it comes later.
      await waitAtMost(this.#askForTurn(params), REQUEST_TIMEOUT_MS);
    } catch (error: unknown) {
      const hasNotStarted = this.#turnId === undefined && !this.#isRunning();
      if (hasNotStarted) {
        throw error;
      }
      failure = describeError(error).message;
    }
    return failure;
  }

  /** Asks for the turn without a time limit, and keeps its id; throws as #request() does. */
  async #askForTurn(params: unknown): Promise<void> {
    try {
      const answer = await this.#request(CodexMethod.startTurn, params, Infinity);
      this.#nameTurn(readAnswer(CodexMethod.startTurn, answer, TurnAnswerSchema).turn.id);
    } catch (error: unknown) {
      if (error instanceof CodexRequestError) {
        this.#endTurn();
      }
      throw error;
    }
  }

  /** Gives this text to the turn while it runs; throws when Codex did not take it. */
  async #steer(text: string): Promise<void> {
    const params = { threadId: this.#threadId, input: toInput(text), expectedTurnId: this.#turnId };
    await this.#request(CodexMethod.steerTurn, params, REQUEST_TIMEOUT_MS);
  }

  /** Notes that the turn of this thread started or ended, also once its events are no longer read. */
  #watch(threadId: string, method: string, params: unknown): void {
    const notified = TurnNotificationSchema.safeParse(params).data;
    // One turn at a time in a thread, and the former one is over: any turn of the thread is this one.
    if (notified?.threadId === threadId) {
      if (method === CodexNotification.turnStarted) {
        this.#nameTurn(notified.turn.id);
        this.#hasTurnStarted = true;
        this.#turnStart.resolve(undefined);
      } else if (method === CodexNotification.turnCompleted) {
        this.#nameTurn(notified.turn.id);
        this.#endTurn();
      }
    } else if (
      method === CodexNotification.turnCompleted &&
      notified?.turn.status === CodexStatus.completed
    ) {
      this.#interruptedSubagents.delete(notified.turn.id);
    }
  }

  /** Keeps the id of the turn, the first time that it is known. */
  #nameTurn(turnId: string): void {
    if (this.#turnId === undefined) {
      this.#turnId = turnId;
    }
  }

  /** Notes that Codex does not run the turn any more. */
  #endTurn(): void {
    this.#hasTurnEnded = true;
    this.#turnEnd.resolve(undefined);
  }

  /** Tells whether a sub-agent works or is about to, as far as Codex said. */
  #isSubagentLeft(threadId: string): boolean {
    const isAtWork =
      this.#subagents.runningUnder(threadId).length > 0 ||
      this.#subagents.isStartExpected(threadId);
    return isAtWork && !this.#hasCodexEnded;
  }

  /** The turns of the sub-agents that Codex was not asked to interrupt yet. */
  #subagentsToInterrupt(threadId: string): RunningSubagent[] {
    const running = this.#subagents.runningUnder(threadId);
    return running.filter(({ turnId }) => !this.#interruptedSubagents.has(turnId));
  }

  /** Interrupts every sub-agent of the turn, once each, and waits for their end until the deadline. */
  async #stopSubagents(threadId: string): Promise<void> {
    while (this.#isSubagentLeft(threadId) && Date.now() < this.#subagentsDeadline) {
      if (this.#subagentsToInterrupt(threadId).length > 0) {
        const askedAt = Date.now();
        await this.#session.settled();
        // The time of a renewal is not that of the sub-agents.
        this.#subagentsDeadline += Date.now() - askedAt;
        // Nothing between the two, as for the turn itself.
        for (const subagent of this.#subagentsToInterrupt(threadId)) {
          this.#interruptedSubagents.add(subagent.turnId);
          void this.#sendInterruption(subagent.threadId, subagent.turnId);
        }
      }
      await waitAtMost(this.#pass.ended, SUBAGENT_LOOK_MS);
    }
  }

  /** Waits for the end of a turn whose final event was given too early, and removes its commands. */
  async #followToEnd(threadId: string): Promise<void> {
    await this.#followTurn(threadId);
    if (this.#isSubagentLeft(threadId)) {
      // Only once more, as for the turn itself.
      this.#interruptedSubagents.clear();
      this.#subagentsDeadline = Date.now() + INTERRUPTION_TIMEOUT_MS;
      await this.#stopSubagents(threadId);
      while (this.#isSubagentLeft(threadId)) {
        await waitAtMost(this.#pass.ended, LATE_SUBAGENT_LOOK_MS);
      }
      await this.#cleanSubagents(threadId);
    }
  }

  /** Waits for the end of the turn itself, without its sub-agents, and removes its commands. */
  async #followTurn(threadId: string): Promise<void> {
    if (this.#isRunning()) {
      const end = Promise.race([this.#turnEnd.promise, this.#pass.ended]);
      if (this.#interruption === undefined) {
        // It had not started in time: nobody would follow it, and it must not work alone.
        await this.#interruptLate(threadId);
      }
      const isAccepted = await Promise.race([this.#interruption, end]);
      if (isAccepted === false) {
        // Only once more: a Codex that refuses again would refuse for ever.
        await this.#interruptLate(threadId);
      }
      await end;
      if (this.#turnId !== undefined) {
        // Before the next turn of this thread, whose own commands must stay.
        await this.#clean(threadId);
      }
    }
  }

  /** Interrupts the turn, however late it starts, and removes its commands if it goes on. */
  async #interruptLate(threadId: string): Promise<void> {
    await this.waitUntilStarted();
    await this.#interrupt(threadId);
    if (this.#isRunning()) {
      await this.#clean(threadId);
    }
  }

  /** Interrupts the turn once it has started, and waits for its end: both in the same limited time. */
  async #interrupt(threadId: string): Promise<void> {
    const deadline = Date.now() + INTERRUPTION_TIMEOUT_MS;
    await waitAtMost(this.waitUntilStarted(), INTERRUPTION_TIMEOUT_MS);
    const leftMs = Math.max(0, deadline - Date.now());
    if (this.#hasTurnStarted && this.#isRunning()) {
      await this.#session.settled();
      // Nothing between the two: Codex may start another renewal, which the interruption would cut.
      if (this.#isRunning()) {
        this.#interruption = this.#sendInterruption(threadId, this.#turnId);
        await waitAtMost(Promise.race([this.#turnEnd.promise, this.#pass.ended]), leftMs);
      }
    }
  }

  /** Asks Codex to interrupt this turn; false when it refuses or does not answer. Never rejects. */
  async #sendInterruption(threadId: string, turnId: string | undefined): Promise<boolean> {
    const params = { threadId, turnId };
    let isAccepted = false;
    try {
      const { client } = this.#pass;
      await client.request(CodexMethod.interruptTurn, params, INTERRUPTION_TIMEOUT_MS);
      isAccepted = true;
    } catch (error: unknown) {
      let code: number | undefined;
      if (error instanceof CodexRequestError) {
        code = error.code;
      }
      // Without the words of Codex, which may quote the conversation.
      log("warn", "a turn of codex was not interrupted", {
        error: describeError(error).name,
        code,
      });
    }
    return isAccepted;
  }

  /** Removes the commands that the turn left; false when they may still run. */
  async #clean(threadId: string): Promise<boolean> {
    let isClean = false;
    if (!this.#hasCodexEnded) {
      try {
        await this.#request(CodexMethod.cleanTerminals, { threadId }, CLEAN_TIMEOUT_MS);
        isClean = true;
      } catch (error: unknown) {
        // Otherwise left false, unless Codex ended.
        isClean =
          error instanceof CodexRequestError && error.message.includes(UNLOADED_THREAD_WORDS);
      }
    }
    // The commands end with Codex.
    return isClean || this.#hasCodexEnded;
  }

  /** Removes the commands that the sub-agents left, even those that ended; false when some may run. */
  async #cleanSubagents(threadId: string): Promise<boolean> {
    const threads = this.#subagents.threadsUnder(threadId);
    const areClean = await Promise.all(threads.map((thread) => this.#clean(thread)));
    return !areClean.includes(false);
  }

  /** Removes the commands left, then gives the last events, with the final one that the user must read. */
  async #finish(threadId: string): Promise<AgentEvent[]> {
    const [isTurnClean, areSubagentsClean] = await Promise.all([
      this.#clean(threadId),
      this.#cleanSubagents(threadId),
    ]);
    const isClean = isTurnClean && areSubagentsClean;
    const lastEvents = this.#lastEvents;
    const codexFinal = lastEvents?.at(-1);
    const isInterrupted = codexFinal === undefined || codexFinal.kind === AgentEventKind.stopped;
    let final: AgentEvent;
    if (codexFinal === undefined && this.#hasCodexEnded) {
      final = this.#failUnlessStopped(CODEX_ENDED_MESSAGE);
    } else if (isInterrupted && this.#isNetworkLost) {
      final = this.#failUnlessStopped(NETWORK_LOST_MESSAGE);
    } else if (isInterrupted && this.#events.isStepLimitReached) {
      final = this.#failUnlessStopped(STEPS_LIMIT_MESSAGE);
    } else if (codexFinal?.kind === AgentEventKind.failed) {
      final = this.#failUnlessStopped(codexFinal.message);
    } else {
      final = codexFinal ?? { kind: AgentEventKind.stopped };
    }
    const hasLeftSubagent =
      final.kind === AgentEventKind.completed && this.#interruptedSubagents.size > 0;
    const mayCommandRun = !isClean || this.#isRunning() || this.#isSubagentLeft(threadId);
    if (mayCommandRun) {
      // Also after a stop: the user must know it.
      final = tellCommandLeft(final);
    }
    let events: AgentEvent[];
    if (lastEvents === undefined) {
      events = this.#events.end(final);
    } else {
      events = lastEvents.slice(0, -1);
      if (hasLeftSubagent) {
        events.push({ kind: AgentEventKind.textDelta, text: SUBAGENT_STOPPED_TEXT });
      }
      events.push(final);
    }
    return events;
  }

  /** The failure of a turn, which is stopped instead when that was asked. */
  #failUnlessStopped(message: string): AgentEvent {
    let final: AgentEvent = { kind: AgentEventKind.failed, message };
    if (this.#stop.aborted) {
      final = { kind: AgentEventKind.stopped };
    }
    return final;
  }

  /** Tells whether Codex runs the turn, or may still start it, as far as it said. */
  #isRunning(): boolean {
    return !this.#hasTurnEnded && !this.#hasCodexEnded;
  }

  /** Gives what a notification says; keeps the last events, which wait for the commands to be removed. */
  #receive(outputs: CodexOutput[]): void {
    const events: AgentEvent[] = [];
    const entries: QueueEntry[] = [];
    for (const output of outputs) {
      if (output.kind === CODEX_QUESTION) {
        events.push(...output.text);
        // Once what comes before is read: its card is shown at once, without waiting in the queue.
        entries.push(() => this.#questions.show(output));
      } else {
        events.push(output);
        entries.push(output);
      }
    }
    if (events.some(isFinalEvent)) {
      // Nobody could answer a question that came before its turn was known to be over.
      this.#lastEvents = events;
      if (this.#events.isLoginRefused) {
        this.#session.refused();
      }
    } else {
      this.#queue.push(entries);
    }
    if (this.#events.isStepLimitReached) {
      this.#stepLimit.resolve(undefined);
    }
    if (!this.#events.isRetrying) {
      clearTimeout(this.#networkTimer);
      this.#networkTimer = undefined;
    } else if (this.#networkTimer === undefined) {
      this.#networkTimer = setTimeout(() => {
        this.#isNetworkLost = true;
        this.#networkLoss.resolve(undefined);
      }, NETWORK_TIMEOUT_MS);
    }
  }

  /** Sends a request; throws the refusal of Codex, that it did not answer in time, or that it ended. */
  async #request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const deadline = Date.now() + timeoutMs;
    let result: unknown;
    try {
      result = await this.#pass.client.request(method, params, timeoutMs);
    } catch (error: unknown) {
      const mayHaveEnded = !(error instanceof CodexRequestError);
      if (mayHaveEnded) {
        // Never past the limit of the request: a turn must end before the runner gives it up.
        await waitForEnd(this.#pass.ended, deadline - Date.now());
      }
      if (this.#hasCodexEnded) {
        throw new Error(CODEX_ENDED_MESSAGE, { cause: error });
      }
      throw error;
    }
    return result;
  }
}

/** The images that the model can see, then the text, which names every file. */
function messageInput(
  { text, attachments = [] }: DriverTurn,
  takesImages: boolean,
): Record<string, unknown>[] {
  const input: Record<string, unknown>[] = [];
  for (const attachment of attachments) {
    if (takesImages && isShownImage(attachment)) {
      input.push({ type: "localImage", path: attachment.path });
    }
  }
  return [...input, ...toInput(withAttachmentList(text, attachments, takesImages))];
}

/** This text as Codex takes it. */
function toInput(text: string): Record<string, unknown>[] {
  return [{ type: "text", text, text_elements: [] }];
}

/** What this answer of Codex holds; throws, without quoting it, when it cannot be read. */
function readAnswer<Answer>(method: string, result: unknown, schema: z.ZodType<Answer>): Answer {
  const answer = schema.safeParse(result);
  if (!answer.success) {
    throw new Error(`Codex gave an answer to ${method} that cannot be read.`);
  }
  return answer.data;
}

/** The failure that says that a command may still run, after the reason if the turn had failed. */
function tellCommandLeft(final: AgentEvent): AgentEvent {
  let message = COMMAND_LEFT_MESSAGE;
  if (final.kind === AgentEventKind.failed && final.message !== "") {
    let reason = cutText(final.message, REASON_MAX_LENGTH);
    if (!SENTENCE_END.test(reason)) {
      reason = `${reason}.`;
    }
    message = `${reason} ${COMMAND_LEFT_MESSAGE}`;
  }
  return { kind: AgentEventKind.failed, message };
}
