import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";

import {
  type AgentEvent,
  AgentEventKind,
  type AgentModel,
  AgentProvider,
  cutText,
  FAILURE_MESSAGE_MAX_LENGTH,
  isFinalEvent,
  isModelOfAnother,
  unsupportedSetting,
  unsupportedSettingMessage,
} from "@jbwittner/shepod-common";
import { z } from "zod";

import type { AgentDriver, DriverTurn } from "../turns/agent-driver.ts";
import { describeError } from "../turns/describe-error.ts";
import { CodexEvents, CodexNotification } from "./codex-events.ts";
import { CodexRequestError } from "./codex-rpc.ts";
import type { CodexPass, CodexSession } from "./codex-session.ts";
import { type CodexThread, CodexThreads } from "./codex-threads.ts";
import { waitAtMost } from "./wait-at-most.ts";

/** What the driver asks Codex for during a turn. */
const CodexMethod = {
  startThread: "thread/start",
  resumeThread: "thread/resume",
  injectItems: "thread/inject_items",
  startTurn: "turn/start",
  interruptTurn: "turn/interrupt",
  cleanTerminals: "thread/backgroundTerminals/clean",
} as const;

/** How long Codex may take to answer an ordinary request. */
const REQUEST_TIMEOUT_MS = 30_000;

/** How long Codex may take to end an interrupted turn, then to remove its commands: within the runner's 10 s. */
const INTERRUPTION_TIMEOUT_MS = 6_000;
const CLEAN_TIMEOUT_MS = 3_000;

/** How long a turn waits for the former one of its conversation, which the runner may have given up. */
const FORMER_TURN_TIMEOUT_MS = 60_000;

/** How long Codex may only say that it tries again: it never ends such a turn by itself. */
const NETWORK_TIMEOUT_MS = 120_000;

/** How long the end of Codex may come after the failure of a request that it did not answer. */
const END_GRACE_MS = 1_000;

/** What the user reads when a turn fails for a reason that is not in the words of Codex. */
const CLOSING_MESSAGE = "The agent is stopping.";
const FORMER_TURN_MESSAGE =
  "The former turn of this conversation has not ended yet. Try again in a moment.";
const NETWORK_LOST_MESSAGE = "Codex lost the network.";
const CODEX_ENDED_MESSAGE = "Codex stopped, turn lost.";
const COMMAND_LEFT_MESSAGE = "A command of this turn may still run in the agent.";

/** Longest reason given before COMMAND_LEFT_MESSAGE, with a period and a space between the two. */
const REASON_MAX_LENGTH = FAILURE_MESSAGE_MAX_LENGTH - COMMAND_LEFT_MESSAGE.length - 2;

/** How Codex refuses to resume a thread that it no longer has. Its code is that of any wrong request. */
const LOST_THREAD_WORDS = "no rollout found for thread id";

/** The instructions that a repository gives to Codex, which does not read them in an untrusted folder. */
const INSTRUCTIONS_FILE = "AGENTS.md";

/** Longest part of these instructions that is sent. */
const INSTRUCTIONS_MAX_LENGTH = 40_000;

/** How the digest of these instructions is computed. */
const DIGEST_ALGORITHM = "sha256";

/** The answer to the start of a thread, or to its resumption. */
const ThreadAnswerSchema = z.object({ thread: z.object({ id: z.string().min(1) }) });

/** The answer to the start of a turn. */
const TurnAnswerSchema = z.object({ turn: z.object({ id: z.string().min(1) }) });

/** The start or the end of a turn, as Codex notifies them. */
const TurnNotificationSchema = z.object({
  threadId: z.string(),
  turn: z.object({ id: z.string().min(1) }),
});

/** What ends a sentence: the words of Codex may have none of these. */
const SENTENCE_END = /[.!?]$/;

/** What the driver needs. */
export type CodexDriverOptions = {
  /** Its owner starts it, and closes it after the driver. */
  session: CodexSession;
  /** The agent's disk, which keeps the thread of each conversation. */
  home: string;
};

/** Runs turns with Codex: each conversation has a thread in the only Codex of the agent. */
export class CodexDriver implements AgentDriver {
  readonly #session: CodexSession;
  readonly #threads: CodexThreads;
  /** One for each turn that is not over; aborted to stop it. */
  readonly #stops = new Set<AbortController>();
  /** What close() waits for: each turn until its final event, but not until Codex ended it. */
  readonly #runs = new Set<Promise<unknown>>();
  /** The last turn of each conversation: resolves once Codex runs neither it nor any before it. */
  readonly #lastTurns = new Map<string, Promise<void>>();
  #isClosed = false;

  /** A driver that asks Codex for nothing until its first turn. */
  constructor({ session, home }: CodexDriverOptions) {
    this.#session = session;
    this.#threads = new CodexThreads(home);
  }

  /**
   * Gives the events of the turn, exactly one of them final, and never throws. Asked to stop, or read
   * no more, the turn goes on until Codex has ended it, even if the runner gave it up.
   */
  async *runTurn(turn: DriverTurn, signal: AbortSignal): AsyncGenerator<AgentEvent> {
    const { conversationId } = turn;
    const stop = new AbortController();
    const queue = new EventQueue();

    /** Passes on the runner's request to stop. */
    function onAbort(): void {
      stop.abort();
    }

    signal.addEventListener("abort", onAbort);
    if (signal.aborted) {
      onAbort();
    }
    this.#stops.add(stop);
    const formerTurn = this.#lastTurns.get(conversationId) ?? Promise.resolve();
    // Not in this generator, which stops at a yield once nobody reads: the end would be cut.
    const run = this.#run(turn, formerTurn, stop.signal, queue);
    this.#runs.add(run);
    const over = run.then((running) => running?.waitUntilOver());
    const lastTurn = Promise.all([formerTurn, over]).then(() => {
      if (this.#lastTurns.get(conversationId) === lastTurn) {
        this.#lastTurns.delete(conversationId);
      }
    });
    this.#lastTurns.set(conversationId, lastTurn);
    try {
      yield* queue.read();
    } finally {
      signal.removeEventListener("abort", onAbort);
      stop.abort();
      await run;
      this.#stops.delete(stop);
      this.#runs.delete(run);
    }
  }

  /**
   * Stops the turns in progress, waits for their final events, and runs none afterwards. The session
   * stays open: closing it ends the turns that Codex did not end.
   */
  async close(): Promise<void> {
    this.#isClosed = true;
    for (const stop of this.#stops) {
      stop.abort();
    }
    await Promise.all(this.#runs);
  }

  /**
   * Runs the whole turn, and puts its events in the queue, which it ends. Never rejects; gives what
   * Codex may still run, undefined when the turn did not reach it.
   */
  async #run(
    turn: DriverTurn,
    formerTurn: Promise<void>,
    stop: AbortSignal,
    queue: EventQueue,
  ): Promise<RunningTurn | undefined> {
    const session = this.#session;
    const events = new CodexEvents(() => session.tokens());
    let pass: CodexPass | undefined;
    let running: RunningTurn | undefined;
    let lastEvents: AgentEvent[];
    try {
      this.#refuseWrongTurn(turn);
      const hasFormerEnded = await waitAtMost(
        Promise.race([formerTurn, whenAborted(stop)]),
        FORMER_TURN_TIMEOUT_MS,
      );
      stop.throwIfAborted();
      if (!hasFormerEnded) {
        throw new Error(FORMER_TURN_MESSAGE);
      }
      pass = await session.enter(stop);
      refuseWrongEffort(turn, session.models());
      running = new RunningTurn(turn, session, pass, events, stop, queue);
      const threadId = await this.#openThread(turn, running);
      lastEvents = await running.converse(threadId);
    } catch (error: unknown) {
      let final: AgentEvent = { kind: AgentEventKind.stopped };
      if (!stop.aborted) {
        final = { kind: AgentEventKind.failed, message: describeError(error).message };
      }
      lastEvents = events.end(final);
    } finally {
      pass?.leave();
    }
    queue.push(lastEvents);
    queue.end();
    return running;
  }

  /** Throws what the user must read when this turn cannot run, whatever Codex would say. */
  #refuseWrongTurn({ model, profile }: DriverTurn): void {
    if (this.#isClosed) {
      throw new Error(CLOSING_MESSAGE);
    }
    if (isModelOfAnother(AgentProvider.codex, model)) {
      throw new Error(`The model ${model} is not a model of Codex.`);
    }
    if (profile !== undefined) {
      const { settings, soul } = profile;
      // The skills and the sub-agents are not in the turn: the profile's owner refuses them.
      const configuration = { settings, soul, subagents: [], files: [] };
      const setting = unsupportedSetting(AgentProvider.codex, configuration);
      if (setting !== undefined) {
        throw new Error(unsupportedSettingMessage(setting));
      }
    }
  }

  /**
   * Resumes the thread of the conversation, or starts one, and gives it the instructions of the folder
   * that it does not have yet. Gives its id; throws when Codex refuses, which keeps the known thread.
   */
  async #openThread(turn: DriverTurn, running: RunningTurn): Promise<string> {
    const { conversationId, folder, model, hasHistory } = turn;
    const settings = {
      cwd: folder,
      model,
      approvalPolicy: "never",
      // The agent's container is the boundary: Codex's own sandbox does not work in it.
      sandbox: "danger-full-access",
      // This exact folder, each time: otherwise its settings could start a program.
      config: { projects: { [folder]: { trust_level: "untrusted" } } },
    };
    let thread = this.#threads.read(conversationId);
    if (thread !== undefined) {
      const params = { threadId: thread.threadId, excludeTurns: true, ...settings };
      try {
        await running.ask(CodexMethod.resumeThread, params, ThreadAnswerSchema);
      } catch (error: unknown) {
        const isLost =
          error instanceof CodexRequestError && error.message.includes(LOST_THREAD_WORDS);
        if (!isLost) {
          throw error;
        }
        thread = undefined;
      }
    }
    if (thread === undefined) {
      if (hasHistory) {
        running.give([{ kind: AgentEventKind.contextLost }]);
      }
      const answer = await running.ask(CodexMethod.startThread, settings, ThreadAnswerSchema);
      thread = { threadId: answer.thread.id };
      // Now, so that the thread is found again even if this turn is stopped.
      this.#threads.write(conversationId, thread);
    }
    await this.#giveInstructions(turn, thread, running);
    return thread.threadId;
  }

  /** Gives the folder's AGENTS.md to this thread as a message of the user, unless it has the same already. */
  async #giveInstructions(
    { conversationId, folder }: DriverTurn,
    { threadId, instructionsDigest }: CodexThread,
    running: RunningTurn,
  ): Promise<void> {
    const text = readInstructions(folder);
    const digest = createHash(DIGEST_ALGORITHM).update(text).digest("hex");
    if (text !== "" && digest !== instructionsDigest) {
      const items = [{ type: "message", role: "user", content: [{ type: "input_text", text }] }];
      await running.ask(CodexMethod.injectItems, { threadId, items }, z.unknown());
      this.#threads.write(conversationId, { threadId, instructionsDigest: digest });
    }
  }
}

/** A turn that has entered the session: its requests, its events as they come, and its end. */
class RunningTurn {
  readonly #turn: DriverTurn;
  readonly #session: CodexSession;
  readonly #pass: CodexPass;
  readonly #events: CodexEvents;
  readonly #stop: AbortSignal;
  readonly #queue: EventQueue;
  #hasCodexEnded = false;
  /** Known from the answer of Codex or from its notifications, whichever comes first. */
  #turnId: string | undefined;
  readonly #turnStart = Promise.withResolvers<undefined>();
  /** True once Codex ended the turn, or refused to start it. */
  #hasTurnEnded = false;
  /** The last events of the turn, the final one included, once Codex has ended it. */
  #lastEvents: AgentEvent[] | undefined;
  readonly #turnEnd = Promise.withResolvers<undefined>();
  /** Runs while Codex only says that it tries again. */
  #networkTimer: NodeJS.Timeout | undefined;
  #isNetworkLost = false;
  readonly #networkLoss = Promise.withResolvers<undefined>();
  #over: Promise<void> = Promise.resolve();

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
    const { text, model, profile } = this.#turn;
    const input = [{ type: "text", text, text_elements: [] }];
    const params: Record<string, unknown> = { threadId, input, model };
    if (profile !== undefined) {
      params["effort"] = profile.settings.effort;
    }
    // Before the request: the first events may come before its answer.
    const unsubscribe = this.#pass.client.onNotification((method, notified) => {
      this.#watch(threadId, method, notified);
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
          whenAborted(this.#stop),
        ]);
        await this.#interrupt(threadId);
        lastEvents = await this.#finish(threadId);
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

  /** Notes that the turn of this thread started or ended, also once its events are no longer read. */
  #watch(threadId: string, method: string, params: unknown): void {
    const notified = TurnNotificationSchema.safeParse(params).data;
    // One turn at a time in a thread, and the former one is over: any turn of the thread is this one.
    if (notified?.threadId === threadId) {
      if (method === CodexNotification.turnStarted) {
        this.#nameTurn(notified.turn.id);
      } else if (method === CodexNotification.turnCompleted) {
        this.#nameTurn(notified.turn.id);
        this.#endTurn();
      }
    }
  }

  /** Keeps the id of the turn, the first time that it is known. */
  #nameTurn(turnId: string): void {
    if (this.#turnId === undefined) {
      this.#turnId = turnId;
      this.#turnStart.resolve(undefined);
    }
  }

  /** Notes that Codex does not run the turn any more. */
  #endTurn(): void {
    this.#hasTurnEnded = true;
    this.#turnEnd.resolve(undefined);
  }

  /** Waits for the end of a turn whose final event was given too early, and removes its commands. */
  async #followToEnd(threadId: string): Promise<void> {
    if (this.#isRunning()) {
      const end = Promise.race([this.#turnEnd.promise, this.#pass.ended]);
      if (this.#turnId === undefined) {
        // Nobody knows of this turn: it must not work alone.
        await Promise.race([this.#turnStart.promise, end]);
        await this.#interrupt(threadId);
        if (this.#isRunning()) {
          await this.#clean(threadId);
        }
      }
      await end;
      if (this.#turnId !== undefined) {
        // Before the next turn of this thread, whose own commands must stay.
        await this.#clean(threadId);
      }
    }
  }

  /** Interrupts the turn if Codex runs it, and waits for its end in a limited time. */
  async #interrupt(threadId: string): Promise<void> {
    if (this.#isRunning()) {
      await this.#session.settled();
    }
    // Nothing between the two: Codex may start another renewal, which the interruption would cut.
    if (this.#isRunning()) {
      const { client, ended } = this.#pass;
      const params = { threadId, turnId: this.#turnId };
      client.request(CodexMethod.interruptTurn, params, INTERRUPTION_TIMEOUT_MS).catch(() => {
        // Only the end of the turn counts, and it may come all the same.
      });
      await waitAtMost(Promise.race([this.#turnEnd.promise, ended]), INTERRUPTION_TIMEOUT_MS);
    }
  }

  /** Removes the commands that the turn left; false when they may still run. */
  async #clean(threadId: string): Promise<boolean> {
    let isClean = false;
    if (!this.#hasCodexEnded) {
      try {
        await this.#request(CodexMethod.cleanTerminals, { threadId }, CLEAN_TIMEOUT_MS);
        isClean = true;
      } catch {
        // Left false, unless Codex ended.
      }
    }
    // The commands end with Codex.
    return isClean || this.#hasCodexEnded;
  }

  /** Removes the commands left, then gives the last events, with the final one that the user must read. */
  async #finish(threadId: string): Promise<AgentEvent[]> {
    const isClean = await this.#clean(threadId);
    const lastEvents = this.#lastEvents;
    const codexFinal = lastEvents?.at(-1);
    const isInterrupted = codexFinal === undefined || codexFinal.kind === AgentEventKind.stopped;
    let final: AgentEvent;
    if (codexFinal === undefined && this.#hasCodexEnded) {
      final = this.#failUnlessStopped(CODEX_ENDED_MESSAGE);
    } else if (isInterrupted && this.#isNetworkLost) {
      final = this.#failUnlessStopped(NETWORK_LOST_MESSAGE);
    } else if (codexFinal?.kind === AgentEventKind.failed) {
      final = this.#failUnlessStopped(codexFinal.message);
    } else {
      final = codexFinal ?? { kind: AgentEventKind.stopped };
    }
    const mayCommandRun = !isClean || this.#isRunning();
    if (mayCommandRun) {
      // Also after a stop: the user must know it.
      final = tellCommandLeft(final);
    }
    let events: AgentEvent[];
    if (lastEvents === undefined) {
      events = this.#events.end(final);
    } else {
      events = [...lastEvents.slice(0, -1), final];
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
  #receive(events: AgentEvent[]): void {
    if (events.some(isFinalEvent)) {
      this.#lastEvents = events;
      if (this.#events.isLoginRefused) {
        this.#session.refused();
      }
    } else {
      this.give(events);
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
      // Never past the limit of the request: a turn must end before the runner gives it up.
      const graceMs = Math.min(END_GRACE_MS, deadline - Date.now());
      const mayHaveEnded = !(error instanceof CodexRequestError) && graceMs > 0;
      if (mayHaveEnded) {
        // When Codex ends, its requests fail a little before or after it is known.
        await waitAtMost(this.#pass.ended, graceMs);
      }
      if (this.#hasCodexEnded) {
        throw new Error(CODEX_ENDED_MESSAGE, { cause: error });
      }
      throw error;
    }
    return result;
  }
}

/** The events of a turn, from the task that runs it to who reads them. */
class EventQueue {
  #events: AgentEvent[] = [];
  #hasEnded = false;
  /** Resolved when something was added since the last look. */
  #change = Promise.withResolvers<undefined>();

  /** Adds events at the end; nobody may read them any more, which is harmless. */
  push(events: AgentEvent[]): void {
    this.#events.push(...events);
    this.#change.resolve(undefined);
  }

  /** Says that no event will be added. */
  end(): void {
    this.#hasEnded = true;
    this.#change.resolve(undefined);
  }

  /** Gives the events as they come, until the end. */
  async *read(): AsyncGenerator<AgentEvent> {
    while (!this.#hasEnded || this.#events.length > 0) {
      await this.#change.promise;
      this.#change = Promise.withResolvers<undefined>();
      const events = this.#events;
      this.#events = [];
      yield* events;
    }
  }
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

/** Throws when the account's models say that this one does not take the effort of the profile. */
function refuseWrongEffort({ model, profile }: DriverTurn, models: AgentModel[] | undefined): void {
  const listed = models?.find(({ name }) => name === model);
  if (profile !== undefined && listed !== undefined) {
    const { effort } = profile.settings;
    // Codex checks nothing: it would send this effort without a word.
    if (!listed.efforts.includes(effort)) {
      throw new Error(`The model ${model} does not take the effort ${effort}.`);
    }
  }
}

/** The start of the folder's AGENTS.md; empty when there is none, or when it is a link out of the folder. */
function readInstructions(folder: string): string {
  let instructions = "";
  try {
    const file = realpathSync(join(folder, INSTRUCTIONS_FILE));
    // A cloned repository could otherwise have any file sent to the model, even the login.
    const isInFolder = file.startsWith(`${realpathSync(folder)}${sep}`);
    if (isInFolder && statSync(file).isFile()) {
      instructions = readFileSync(file, "utf8");
    }
  } catch {
    // Most often there is none.
  }
  return cutText(instructions, INSTRUCTIONS_MAX_LENGTH);
}

/** Resolves when this signal is aborted, or at once if it is already. */
function whenAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
    } else {
      signal.addEventListener(
        "abort",
        () => {
          resolve();
        },
        { once: true },
      );
    }
  });
}
