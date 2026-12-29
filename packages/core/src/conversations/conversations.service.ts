import { randomUUID } from "node:crypto";

import {
  type AgentEvent,
  AgentEventKind,
  type AnswerRequest,
  type ApiError,
  ApiErrorCode,
  type CommandDetails,
  type Conversation,
  type ConversationEvent,
  ConversationEventKind,
  ConversationState,
  cutText,
  FAILURE_MESSAGE_MAX_LENGTH,
  isFinalEvent,
  log,
  MessageType,
  type Question,
  type QuestionAnswer,
  QuestionOutcome,
  ReplyKind,
  TITLE_MAX_LENGTH,
  type TurnConfiguration,
  TURNS_RESUME_TIMEOUT_MS,
  type TurnStart,
} from "@jbwittner/shepod-common";

import { AttachmentsRefusedError } from "../attachments/attachment-store.ts";
import {
  ResolutionKind,
  type ResolvedConfiguration,
} from "../configuration/configuration.service.ts";
import {
  ALREADY_STORED,
  ConversationStore,
  type NewConversation,
  type StartedTurn,
  type StoredQuestion,
  StoreUnavailableError,
  type UnfinishedConversation,
  type UnfinishedTurn,
} from "./conversation-store.ts";
import { EventStream } from "./event-stream.ts";
import { TextBatcher } from "./text-batcher.ts";

/** What the gateway reports about a turn. */
export type TurnListener = {
  /** Something happened during the turn, with the number that its agent gave to this event. */
  onEvent(event: AgentEvent, sequence: number): void;
  /** The turn will report nothing more, for the reason of this message. */
  onLost(message: string): void;
  /** Its agent is back without ever having received it: it can start again. Nothing more will be told. */
  onNotReceived(): void;
  /** Its agent is away for now: what was just sent to it may be lost. */
  onDetached(): void;
};

/** A turn with the configuration it must run with, absent without a repository. */
export type ConfiguredTurn = Omit<TurnStart, "configurationId"> & {
  configuration?: TurnConfiguration;
};

/** The way turns reach the agents; the agents' WebSocket implements it. */
export interface TurnGateway {
  /** Why this agent cannot take a turn, or undefined when it can. */
  refusal(agent: string): ApiError | undefined;
  /** Why this agent cannot answer with this model; undefined when it can, or when it is offline. */
  modelRefusal(agent: string, model: string): ApiError | undefined;
  /** Why this agent cannot receive files; undefined when it can, or when it is offline. */
  attachmentsRefusal(agent: string): ApiError | undefined;
  /** What this agent uses for a turn that starts now, or why it can use nothing. */
  configurationOf(agent: string): ResolvedConfiguration;
  /** The process of this agent that is connected; undefined when it is offline. */
  instanceOf(agent: string): string | undefined;
  /** Why a message for this agent, with this chosen model if any, must wait to start; undefined when it can. */
  waitReason(agent: string, model?: string): string | undefined;
  /** Calls this listener each time waitReason() may have changed for an agent. */
  onChange(listener: (agent: string) => void): void;
  /** Says that follow() was called for every turn of the former core: the agents can now be answered. */
  open(): void;
  /**
   * Gives the turn to the agent; onNotReceived() tells when it did not get it. An agent that is no
   * longer ready takes it too: it fails the turn itself, and says why.
   */
  start(agent: string, turn: ConfiguredTurn, listener: TurnListener): void;
  /** Goes on with a turn that a former core gave to this agent. */
  follow(agent: string, turn: UnfinishedTurn, listener: TurnListener): void;
  /** Tells the agent that the events of this turn are stored up to this number. */
  acknowledge(turnId: string, sequence: number): void;
  /** Asks the agent to stop this turn, now and each time it comes back; true when it could be told now. */
  stop(agent: string, turnId: string): boolean;
  /** Asks the agent to stop a turn that the core has ended itself, and forgets it: nothing more is told of it. */
  abandon(agent: string, turnId: string): void;
  /** Gives the agent the user's reply to its question; false when it cannot be sent. */
  answer(agent: string, message: QuestionAnswer): boolean;
}

/** The agent cannot take a message now; nothing was stored. */
export class TurnRefusedError extends Error {
  /** Why, as the front end receives it. */
  readonly reason: ApiError;

  /** A refusal for this reason. */
  constructor(reason: ApiError) {
    super(reason.message);
    this.name = "TurnRefusedError";
    this.reason = reason;
  }
}

/** No conversation has this id. */
export class UnknownConversationError extends Error {
  /** An error that names no id. */
  constructor() {
    super("unknown conversation");
    this.name = "UnknownConversationError";
  }
}

/** The choices do not fit the questions that were asked; nothing was sent. */
export class InvalidAnswerError extends Error {
  /** An error that quotes neither the questions nor the choices. */
  constructor() {
    super("the choices do not fit the questions");
    this.name = "InvalidAnswerError";
  }
}

/** Why an answer is refused whose question is closed, already answered, or lost with its turn. */
const QUESTION_CLOSED: ApiError = {
  code: ApiErrorCode.questionClosed,
  message: "The agent no longer waits for this answer.",
};

/** Why an answer is refused whose agent is away: its question is still open. */
const AGENT_AWAY: ApiError = {
  code: ApiErrorCode.agentOffline,
  message: "The agent is offline.",
};

/** Why an answer is refused about which the agent said nothing: its question is still open. */
const ANSWER_NOT_CONFIRMED: ApiError = {
  code: ApiErrorCode.questionClosed,
  message: "The agent did not confirm this answer in time. You can send it again.",
};

/** Why a cancel is refused whose message has started, ended or been cancelled already. */
const TURN_NOT_WAITING: ApiError = {
  code: ApiErrorCode.turnNotWaiting,
  message: "This message has started: stop the turn instead.",
};

/** Why a turn was lost that the agent never took. */
const NOT_TAKEN_MESSAGE = "The agent could not take this turn, turn lost.";

/** Most times that a turn is given to an agent that never receives it: it may refuse it each time. */
const GIVES_MAX = 3;

/** Why a turn failed that an error of the core kept from its agent. */
const NOT_GIVEN_MESSAGE = "The core could not give this turn to its agent, turn lost.";

/** Starts the failure of a turn whose agent has no usable configuration. */
const NOT_CONFIGURED_PREFIX = "The agent cannot be used: ";

/** Why the turns failed that the database could not follow. */
const STORE_FAILED_MESSAGE = "The database was unavailable, turn lost.";

/** Why a turn failed whose agent reports faster than the database writes. */
const TOO_MANY_EVENTS_MESSAGE = "The agent sent too many events, turn lost.";

/** Most events of one turn that wait to be written: past it, they would fill the memory. */
const MAX_WAITING_EVENTS = 1000;

/**
 * Longest silence of the agent about a reply it was sent. An agent may need 30 seconds to give the
 * reply to its provider: a shorter limit would refuse replies that it takes.
 */
const DELIVERY_TIMEOUT_MS = 45_000;

/** Delay before the core tries again to record a failure. */
const FAILURE_RETRY_DELAY_MS = 5000;

/** Delay before the core tries again a write that the database certainly did not store. */
const WRITE_RETRY_DELAY_MS = 1000;

/** How long such a write is tried again: a restart of Postgres fits in it, and the turn goes on. */
const WRITE_RETRY_PERIOD_MS = 30_000;

/**
 * Longest wait, at the shutdown, for the cancels already asked: time for a last answer of the database, in
 * the 10 seconds of the whole shutdown.
 */
const CLOSING_WRITES_TIMEOUT_MS = 5000;

/** Events read at once when those published are caught up with those stored. */
const EVENTS_PAGE_SIZE = 500;

/** Between two lines of a message, whatever the system it was written on. */
const LINE_BREAK = /[\r\n]/;

/** The one character Postgres refuses in a title, and what replaces it. */
const NUL_CHARACTER = "\0";
const REPLACEMENT_CHARACTER = "\uFFFD";

/** The question a turn waits on, as the agent sent it. */
type OpenQuestion = {
  questionId: string;
  questions: Question[];
  /** The request whose reply is on its way: settled once the agent, or the end of the turn, decides. */
  delivery: PromiseWithResolvers<void> | undefined;
  /** Ends the wait for an agent that says nothing of this reply. */
  deliveryTimer: NodeJS.Timeout | undefined;
};

/** The turn an agent runs now. */
type RunningTurn = {
  turnId: string;
  batcher: TextBatcher;
  question: OpenQuestion | undefined;
  /** True once its end is known, even if not stored yet: what comes next about it is ignored. */
  hasEnded: boolean;
  /** Events queued for the store and not written yet. */
  waitingWrites: number;
  /** True once an event could not be stored: storing the next ones would make a hole. */
  hasFailedWrite: boolean;
  /** True once the user asked to stop it. */
  isStopRequested: boolean;
};

/** What the core knows of a conversation while it writes to it, or while a turn of it runs. */
type ConversationWork = {
  id: string;
  agent: string;
  /** Ends with the last piece of work asked for: the next one starts after it. */
  lastPiece: Promise<void>;
  /** Number of the last event published. */
  lastNumber: number;
  running: RunningTurn | undefined;
  /** True while the store marks the next turn running, which is then not known here yet. */
  isStarting: boolean;
  /** Turns to stop that were named meanwhile: the one that starts may be among them. */
  stopsWhileStarting: Set<string>;
  /** The last turn given, and how many times in a row: its agent may never receive it. */
  lastGiven: { turnId: string; times: number } | undefined;
  /** Why the unfinished turns failed, until the store has recorded it. */
  unrecordedFailure: string | undefined;
  retryTimer: NodeJS.Timeout | undefined;
  /** Set while its next message waits for what its agent lacks to start it. */
  wait: AgentWait | undefined;
};

/** A message that waits for its agent: why, and what ends the wait. */
type AgentWait = { reason: string; timer: NodeJS.Timeout };

/**
 * The rules of the conversations: one turn at a time in each, in the order of the messages, and
 * every turn ends. The writes of a conversation follow each other in one chain of promises. What a
 * turn reports is written again, for a while, when it was certainly not stored; otherwise, or past
 * this while, the answer would have a hole or a double, so all the unfinished turns are failed.
 */
export class ConversationsService {
  readonly #store: ConversationStore;
  readonly #gateway: TurnGateway;
  readonly #events: EventStream;
  readonly #works = new Map<string, ConversationWork>();
  /** What ends at once each wait before a write is tried again. */
  readonly #retryWaits = new Set<() => void>();
  /** The writes of the stops, cancels and deletions that have not ended: the shutdown waits for them. */
  readonly #cancelWrites = new Set<Promise<void>>();
  #isClosed = false;

  /** A service on this store, giving the turns to this gateway and the stored events to this stream. */
  constructor(store: ConversationStore, gateway: TurnGateway, events: EventStream) {
    this.#store = store;
    this.#gateway = gateway;
    this.#events = events;
    gateway.onChange((agent) => {
      for (const work of this.#works.values()) {
        if (work.agent === agent && work.wait !== undefined) {
          this.#askForNextTurn(work);
        }
      }
    });
    store.onOpen((unfinished) => {
      this.resume(unfinished);
    });
    store.onClosing(() => this.finishCancels());
  }

  /**
   * Goes on with what a former core left: its running turns with their open question, and the messages
   * that wait. Then lets the agents in, which say what they still run.
   */
  resume(unfinished: UnfinishedConversation[]): void {
    for (const { id, agent, lastNumber, running } of unfinished) {
      const work = this.#addWork(id, agent, lastNumber);
      if (running === undefined) {
        this.#askForNextTurn(work);
      } else {
        const turn = this.#follow(work, running.turnId);
        if (running.question !== undefined) {
          turn.question = openQuestion(running.question);
        }
        turn.isStopRequested = running.isStopRequested;
        this.#gateway.follow(agent, running, this.#listenerOf(work, turn));
      }
    }
    this.#gateway.open();
  }

  /**
   * Creates a conversation with its first message, answered by this model or by the agent's default, with
   * the files of these ids. Throws TurnRefusedError if the agent cannot take it, or AttachmentsRefusedError.
   */
  async create(
    agent: string,
    text: string,
    model?: string,
    attachments?: string[],
  ): Promise<Conversation> {
    this.#checkAgent(agent, model, attachments);
    const id = randomUUID();
    const work = this.#addWork(id, agent, 0);
    const input: NewConversation = {
      id,
      agent,
      title: titleOf(text),
      turnId: randomUUID(),
      text,
    };
    if (model !== undefined) {
      input.model = model;
    }
    if (attachments !== undefined) {
      input.attachments = attachments;
    }
    const { conversation } = await this.#storeMessage(work, () => this.#store.create(input));
    return conversation;
  }

  /**
   * Adds a message, which waits for those before it, answered by this model or by the agent's default, with
   * the files of these ids. Throws UnknownConversationError, or as create() does.
   */
  async addTurn(id: string, text: string, model?: string, attachments?: string[]): Promise<void> {
    const conversation = await this.#store.find(id);
    if (conversation === undefined) {
      throw new UnknownConversationError();
    }
    let lastNumber = 0;
    if (!this.#works.has(id)) {
      lastNumber = await this.#store.lastEventNumber(id);
    }
    // Before the work is added: only its last piece removes it, and a refused message has none.
    this.#checkAgent(conversation.agent, model, attachments);
    // Another message may have come meanwhile: its work goes on, and this number is outdated.
    const work = this.#works.get(id) ?? this.#addWork(id, conversation.agent, lastNumber);
    await this.#storeMessage(work, async () => {
      const event = await this.#store.addTurn(id, randomUUID(), text, model, attachments);
      if (event === undefined) {
        // Deleted meanwhile, from another tab.
        throw new UnknownConversationError();
      }
      return { event };
    });
  }

  /**
   * Deletes a conversation once its writes in progress have ended, then stops its turn; gives the agent
   * that still has its folder. Throws UnknownConversationError, or the store's error: all then goes on.
   */
  async delete(id: string): Promise<string> {
    let work = this.#works.get(id);
    if (work === undefined) {
      const conversation = await this.#store.find(id);
      if (conversation === undefined) {
        throw new UnknownConversationError();
      }
      const lastNumber = await this.#store.lastEventNumber(id);
      work = this.#works.get(id) ?? this.#addWork(id, conversation.agent, lastNumber);
    }
    const { agent } = work;
    await this.#finishBeforeClosing(this.#deleteStored(work));
    return agent;
  }

  /**
   * Asks the agent to stop this turn, even if it is away now, and cancels what waits; does nothing when it
   * is not running. Throws UnknownConversationError, or the store's error when neither sent nor kept.
   */
  async stop(id: string, turnId: string): Promise<void> {
    const work = this.#works.get(id);
    const running = work?.running;
    const isRunning = running !== undefined && running.turnId === turnId && !running.hasEnded;
    if (work !== undefined && isRunning) {
      running.isStopRequested = true;
      // First, so that the messages are cancelled before the end of the turn is stored.
      void this.#finishBeforeClosing(this.#cancelWaiting(work, turnId));
      const isSent = this.#gateway.stop(work.agent, turnId);
      try {
        // Not behind the writes that wait: the user gets an answer at once.
        await this.#finishBeforeClosing(this.#store.requestStop(id, turnId));
      } catch (error: unknown) {
        logStoreFailure(work, error, "stop not stored");
        if (!isSent) {
          throw error;
        }
      }
    } else if (work?.isStarting === true && !this.#isClosed) {
      work.stopsWhileStarting.add(turnId);
      // Now, and not once the turn has started: a message sent meanwhile must not be cancelled.
      void this.#finishBeforeClosing(this.#cancelWaiting(work, turnId));
    } else {
      const conversation = await this.#store.find(id);
      if (conversation === undefined) {
        throw new UnknownConversationError();
      }
      if (this.#isClosed) {
        // The turn may go on in the next core, which then stops it, and must start no message after it.
        if (work !== undefined) {
          void this.#finishBeforeClosing(this.#cancelWaiting(work, turnId));
        }
        await this.#finishBeforeClosing(this.#store.requestStop(id, turnId));
      }
    }
  }

  /**
   * Cancels a message that waits: its agent never gets it. Throws UnknownConversationError, or
   * TurnRefusedError when it no longer waits, or the store's error when it could not be stored.
   */
  async cancel(id: string, turnId: string): Promise<void> {
    let work = this.#works.get(id);
    if (work === undefined) {
      const conversation = await this.#store.find(id);
      if (conversation === undefined) {
        throw new UnknownConversationError();
      }
      if (this.#isClosed) {
        // Once closed, a conversation is forgotten even with messages that wait: the next core has them.
        const lastNumber = await this.#store.lastEventNumber(id);
        work = this.#works.get(id) ?? this.#addWork(id, conversation.agent, lastNumber);
      }
    }
    let event: ConversationEvent | undefined;
    if (work !== undefined) {
      event = await this.#finishBeforeClosing(this.#cancelQueued(work, turnId));
    }
    if (event === undefined) {
      throw new TurnRefusedError(TURN_NOT_WAITING);
    }
  }

  /**
   * Gives the agent the reply to its open question; resolves once it took it and that is stored. Throws
   * UnknownConversationError, InvalidAnswerError, or TurnRefusedError when the agent does not take it.
   */
  async answer(id: string, answer: AnswerRequest): Promise<void> {
    const { turnId, questionId, reply } = answer;
    const work = this.#works.get(id);
    const turn = work?.running;
    const question = turn?.question;
    if (turn === undefined && (await this.#store.find(id)) === undefined) {
      throw new UnknownConversationError();
    }
    if (this.#isClosed) {
      // The question is still open for the next core.
      throw new TurnRefusedError(AGENT_AWAY);
    }
    const isNamed = turn?.turnId === turnId && question?.questionId === questionId;
    const isAnswerable = isNamed && question.delivery === undefined;
    if (work === undefined || question === undefined || !isAnswerable) {
      throw new TurnRefusedError(QUESTION_CLOSED);
    }
    if (reply.kind === ReplyKind.choices && !isFitting(reply.choices, question.questions)) {
      throw new InvalidAnswerError();
    }
    const delivery: PromiseWithResolvers<void> = Promise.withResolvers();
    // Set before answer(), during which the turn may already be lost.
    question.delivery = delivery;
    question.deliveryTimer = setTimeout(() => {
      refuseDelivery(question, ANSWER_NOT_CONFIRMED);
    }, DELIVERY_TIMEOUT_MS);
    const message: QuestionAnswer = { type: MessageType.questionAnswer, turnId, questionId, reply };
    if (!this.#gateway.answer(work.agent, message)) {
      // The question stays open: the user can answer it again.
      refuseDelivery(question, AGENT_AWAY);
    }
    await delivery.promise;
  }

  /** The most recently active conversations, newest first. */
  async list(): Promise<Conversation[]> {
    const conversations = await this.#store.list();
    return conversations.map((conversation) => this.#withWaiting(conversation));
  }

  /** The conversation with this id; undefined when there is none. */
  async find(id: string): Promise<Conversation | undefined> {
    let conversation = await this.#store.find(id);
    if (conversation !== undefined) {
      conversation = this.#withWaiting(conversation);
    }
    return conversation;
  }

  /** What was kept of the command that starts with this event; undefined when it starts no tool. */
  commandDetails(id: string, number: number): Promise<CommandDetails | undefined> {
    return this.#store.commandDetails(id, number);
  }

  /** Nest's first shutdown step: closes before the agents' sockets and the database do, in any module. */
  onModuleDestroy(): void {
    this.close();
  }

  /** Stops every timer, and gives, fails or stops no more turn: the next core goes on with them. */
  close(): void {
    this.#isClosed = true;
    for (const work of this.#works.values()) {
      clearTimeout(work.retryTimer);
      endWait(work);
      if (work.running !== undefined) {
        this.#endTurn(work.running);
      }
    }
    for (const endRetryWait of this.#retryWaits) {
      endRetryWait();
    }
  }

  /**
   * Waits, once closed, for the writes of the stops, cancels and deletions already asked: the next core
   * must start none of their messages. Ends in time, even when the database never answers; never rejects.
   */
  async finishCancels(): Promise<void> {
    const timeUp: PromiseWithResolvers<boolean> = Promise.withResolvers();
    const timer = setTimeout(() => {
      timeUp.resolve(false);
    }, CLOSING_WRITES_TIMEOUT_MS);
    let isTimeLeft = true;
    // Again after each wait: another stop may have been asked meanwhile.
    while (this.#cancelWrites.size > 0 && isTimeLeft) {
      const allWritten = Promise.all(this.#cancelWrites).then(() => true);
      isTimeLeft = await Promise.race([allWritten, timeUp.promise]);
    }
    clearTimeout(timer);
  }

  /** Has the shutdown wait for this write of a stop, a cancel or a deletion; gives it back. */
  #finishBeforeClosing<Result>(write: Promise<Result>): Promise<Result> {
    const forget = (): void => {
      this.#cancelWrites.delete(ended);
    };
    // Whoever asked for the write handles its failure.
    const ended = write.then(forget, forget);
    this.#cancelWrites.add(ended);
    return write;
  }

  /** This conversation as stored, or waiting while its running turn has an open question. */
  #withWaiting(conversation: Conversation): Conversation {
    let shown = conversation;
    const isRunning = conversation.state === ConversationState.running;
    const hasQuestion = this.#works.get(conversation.id)?.running?.question !== undefined;
    if (isRunning && hasQuestion) {
      shown = { ...conversation, state: ConversationState.waiting };
    }
    return shown;
  }

  /** Marks this turn as ended: forgets its waiting text, and refuses the reply on its way to its question. */
  #endTurn(turn: RunningTurn): void {
    turn.hasEnded = true;
    turn.batcher.discard();
    refuseDelivery(turn.question);
    turn.question = undefined;
  }

  /** Throws TurnRefusedError when this agent cannot take a turn now, or not with this chosen model or files. */
  #checkAgent(agent: string, model: string | undefined, attachments: unknown[] | undefined): void {
    const refusal = this.#gateway.refusal(agent) ?? this.#messageRefusal(agent, model, attachments);
    if (refusal !== undefined) {
      throw new TurnRefusedError(refusal);
    }
  }

  /** Why this agent cannot take a message with this chosen model or these files; undefined when it can. */
  #messageRefusal(
    agent: string,
    model: string | undefined,
    attachments: unknown[] | undefined,
  ): ApiError | undefined {
    let refusal: ApiError | undefined;
    if (model !== undefined) {
      refusal = this.#gateway.modelRefusal(agent, model);
    }
    if (refusal === undefined && attachments !== undefined) {
      refusal = this.#gateway.attachmentsRefusal(agent);
    }
    return refusal;
  }

  /** Starts following a conversation whose last event has this number. */
  #addWork(id: string, agent: string, lastNumber: number): ConversationWork {
    const work: ConversationWork = {
      id,
      agent,
      lastPiece: Promise.resolve(),
      lastNumber,
      running: undefined,
      isStarting: false,
      stopsWhileStarting: new Set(),
      lastGiven: undefined,
      unrecordedFailure: undefined,
      retryTimer: undefined,
      wait: undefined,
    };
    this.#works.set(id, work);
    return work;
  }

  /** Runs this piece of work after those of the same conversation, and gives its result. */
  #enqueue<Result>(work: ConversationWork, piece: () => Promise<Result>): Promise<Result> {
    const result = work.lastPiece.then(piece);
    const forgetIfLast = (): void => {
      if (work.lastPiece === ended) {
        this.#forgetIfIdle(work);
      }
    };
    // Whoever asked for the piece handles its failure; the next piece starts either way.
    const ended = result.then(forgetIfLast, forgetIfLast);
    work.lastPiece = ended;
    return result;
  }

  /** Forgets a conversation where nothing runs, waits for its agent nor has to be recorded: the store knows it. */
  #forgetIfIdle(work: ConversationWork): void {
    const isIdle =
      work.running === undefined && work.wait === undefined && work.unrecordedFailure === undefined;
    if (isIdle) {
      this.#works.delete(work.id);
    }
  }

  /**
   * Runs this write, again each second for a while as long as it was certainly not stored; rejects with
   * its last error. Called inside a piece of work, so that the writes that follow wait, in order.
   */
  async #writeWithRetries<Result>(
    work: ConversationWork,
    write: () => Promise<Result>,
  ): Promise<Result> {
    const startedAt = performance.now();
    let written: { result: Result } | undefined;
    let failures = 0;
    while (written === undefined) {
      try {
        written = { result: await write() };
      } catch (error: unknown) {
        const isTimeLeft = performance.now() - startedAt < WRITE_RETRY_PERIOD_MS;
        if (!isCertainlyNotStored(error) || !isTimeLeft || this.#isClosed) {
          throw error;
        }
        failures += 1;
        // Once for the whole wait, which may take many attempts.
        if (failures === 1) {
          logStoreFailure(work, error, "conversation not stored yet, tried again");
        }
        const isStillOpen = await this.#waitBeforeRetry();
        if (!isStillOpen) {
          throw error;
        }
      }
    }
    return written.result;
  }

  /** Waits for the delay between two attempts; false, at once, when the service closes meanwhile. */
  #waitBeforeRetry(): Promise<boolean> {
    return new Promise((resolve) => {
      const endRetryWait = (): void => {
        clearTimeout(timer);
        this.#retryWaits.delete(endRetryWait);
        resolve(!this.#isClosed);
      };
      const timer = setTimeout(endRetryWait, WRITE_RETRY_DELAY_MS);
      this.#retryWaits.add(endRetryWait);
    });
  }

  /** Stores a message with this write, publishes it, then starts its turn if none runs. */
  #storeMessage<Result extends { event: ConversationEvent }>(
    work: ConversationWork,
    write: () => Promise<Result>,
  ): Promise<Result> {
    return this.#enqueue(work, async () => {
      // First, so that a failure not recorded yet does not take this message with it.
      await this.#recordFailure(work);
      let result: Result;
      try {
        result = await write();
      } catch (error: unknown) {
        // Not tried again: the user is told at once, and still has the text.
        const mayBeStored =
          !(error instanceof UnknownConversationError) && !isCertainlyNotStored(error);
        if (mayBeStored) {
          // Failed with the others, so that a message reported as refused never runs.
          this.#abandonTurns(work);
        }
        throw error;
      }
      this.#publish(work, result.event);
      this.#askForNextTurn(work);
      return result;
    });
  }

  /** Deletes this conversation in its place among the writes, then forgets it: its turn and all that waits. */
  #deleteStored(work: ConversationWork): Promise<void> {
    return this.#enqueue(work, async () => {
      let wasStored = true;
      try {
        wasStored = (await this.#store.delete(work.id)) !== undefined;
      } catch (error: unknown) {
        // Not tried again: the user is told at once, and the turn goes on.
        if (isCertainlyNotStored(error)) {
          throw error;
        }
        // It may be deleted: a second deletion is harmless, and settles it.
        await this.#writeWithRetries(work, () => this.#store.delete(work.id));
      }
      const { running } = work;
      work.running = undefined;
      work.unrecordedFailure = undefined;
      clearTimeout(work.retryTimer);
      work.retryTimer = undefined;
      endWait(work);
      if (running !== undefined) {
        this.#endTurn(running);
        this.#gateway.abandon(work.agent, running.turnId);
      }
      this.#events.end(work.id);
      if (!wasStored) {
        throw new UnknownConversationError();
      }
    });
  }

  /** Cancels this message in its place among the writes, and publishes it; undefined when it does not wait. */
  #cancelQueued(work: ConversationWork, turnId: string): Promise<ConversationEvent | undefined> {
    return this.#enqueue(work, async () => {
      // First, so that the events it publishes keep their place before this one.
      await this.#recordFailure(work);
      let event: ConversationEvent | undefined;
      try {
        event = await this.#store.cancelQueued(work.id, turnId);
        if (event !== undefined) {
          this.#publish(work, event);
        }
      } catch (error: unknown) {
        // Not tried again: the user is told at once, and can ask again.
        if (isCertainlyNotStored(error)) {
          throw error;
        }
        const published = await this.#cancelAgain(work, () =>
          this.#store.cancelQueued(work.id, turnId),
        );
        event = published.find(
          (one) => one.kind === ConversationEventKind.turnCancelled && one.turnId === turnId,
        );
      }
      // Also ends the wait for the agent when no message is left.
      this.#askForNextTurn(work);
      return event;
    });
  }

  /**
   * Cancels the messages that wait behind this turn, in its place among the writes, and publishes them;
   * does nothing if this turn is not the running one by then. Never rejects.
   */
  async #cancelWaiting(work: ConversationWork, turnId: string): Promise<void> {
    const cancel = (): Promise<ConversationEvent[]> => this.#store.cancelWaiting(work.id, turnId);
    try {
      await this.#enqueue(work, async () => {
        // While a turn runs, no failure waits to be recorded, nor any event to be published.
        if (work.running?.turnId === turnId) {
          try {
            const events = await this.#writeWithRetries(work, cancel);
            for (const event of events) {
              this.#publish(work, event);
            }
          } catch (error: unknown) {
            if (isCertainlyNotStored(error)) {
              // Otherwise the agent would go on with the next message, although the user stopped it.
              this.#abandonTurns(work);
              throw error;
            }
            await this.#cancelAgain(work, cancel);
          }
        }
      });
    } catch (error: unknown) {
      logStoreFailure(work, error, "waiting messages not cancelled");
    }
  }

  /**
   * After a cancel that may have been stored: cancels again, which is harmless, then publishes and gives
   * what either attempt stored. When nobody can tell, abandons the turns and throws.
   */
  async #cancelAgain(
    work: ConversationWork,
    cancel: () => Promise<unknown>,
  ): Promise<ConversationEvent[]> {
    let published: ConversationEvent[];
    try {
      await this.#writeWithRetries(work, cancel);
      published = await this.#writeWithRetries(work, () => this.#publishMissed(work));
    } catch (error: unknown) {
      // Last resort, as nobody knows if it is stored: the running turn and all those that wait fail.
      this.#abandonTurns(work);
      throw error;
    }
    return published;
  }

  /** Queues the start of the next turn, which also records a failure that waits. */
  #askForNextTurn(work: ConversationWork): void {
    void this.#enqueue(work, () => this.#startNextTurn(work));
  }

  /**
   * Records the failure that waits, then starts the oldest waiting turn if none runs and if its agent
   * can take it; never throws.
   */
  async #startNextTurn(work: ConversationWork): Promise<void> {
    try {
      await this.#recordFailure(work);
      let isReady = false;
      if (work.running === undefined && !this.#isClosed) {
        const queued = await this.#writeWithRetries(work, () =>
          this.#store.nextQueuedTurn(work.id),
        );
        let reason: string | undefined;
        if (queued !== undefined) {
          reason = this.#gateway.waitReason(work.agent, queued.model);
          isReady = reason === undefined;
        }
        this.#waitForAgent(work, reason);
      }
      const canStart = isReady && !this.#isClosed;
      if (canStart) {
        work.isStarting = true;
        const { next, configuration } = await this.#writeWithRetries(work, async () => {
          // Read once for each attempt: what the turn receives is what its first event names.
          const resolved = this.#gateway.configurationOf(work.agent);
          let commit: string | undefined;
          if (resolved.kind === ResolutionKind.ready) {
            commit = resolved.configuration.commit;
          }
          const started = await this.#store.startNextTurn(
            work.id,
            commit,
            this.#gateway.instanceOf(work.agent),
          );
          return { next: started, configuration: resolved };
        });
        if (next !== undefined) {
          this.#publish(work, next.event);
          if (!this.#isClosed) {
            this.#giveTurn(work, next, configuration);
          } else {
            // Left to the next core, which must know of a stop asked meanwhile and start nothing after it.
            this.#endTurn(this.#follow(work, next.turnId));
            if (work.stopsWhileStarting.has(next.turnId)) {
              await this.#store.requestStop(work.id, next.turnId);
            }
          }
        }
      }
    } catch (error: unknown) {
      logStoreFailure(work, error);
      if (work.unrecordedFailure === undefined) {
        work.unrecordedFailure = STORE_FAILED_MESSAGE;
      }
      this.#retryLater(work);
    } finally {
      work.isStarting = false;
      work.stopsWhileStarting.clear();
    }
  }

  /**
   * Keeps the messages of a conversation waiting for this reason, 15 minutes at most in all, then fails
   * them with it. Ends the wait when there is none.
   */
  #waitForAgent(work: ConversationWork, reason: string | undefined): void {
    if (reason === undefined || this.#isClosed) {
      endWait(work);
    } else if (work.wait !== undefined) {
      work.wait.reason = reason;
    } else {
      const wait: AgentWait = {
        reason,
        timer: setTimeout(() => {
          void this.#enqueue(work, async () => {
            // Otherwise the message started while this waited for its place.
            if (work.wait === wait) {
              work.wait = undefined;
              work.unrecordedFailure = cutText(wait.reason, FAILURE_MESSAGE_MAX_LENGTH);
            }
            await this.#startNextTurn(work);
          });
        }, TURNS_RESUME_TIMEOUT_MS),
      };
      work.wait = wait;
    }
  }

  /**
   * Gives a turn that the store marked running to its agent, with its configuration, its model and its
   * files; it fails when one of them cannot be used.
   */
  #giveTurn(work: ConversationWork, next: StartedTurn, configuration: ResolvedConfiguration): void {
    const { turnId, text, hasHistory, model, attachments } = next;
    // Set before start(), which may already report events or a lost turn.
    const turn = this.#follow(work, turnId);
    let failure: string | undefined;
    if (configuration.kind === ResolutionKind.refused) {
      failure = `${NOT_CONFIGURED_PREFIX}${configuration.message}`;
    } else {
      // Checked again: the agent, or its provider, may have changed while the message waited.
      failure = this.#messageRefusal(work.agent, model, attachments)?.message;
    }
    if (failure !== undefined) {
      this.#record(work, turn, {
        kind: AgentEventKind.failed,
        message: cutText(failure, FAILURE_MESSAGE_MAX_LENGTH),
      });
    } else {
      const start: ConfiguredTurn = {
        type: MessageType.turnStart,
        conversationId: work.id,
        turnId,
        text,
        hasHistory,
      };
      if (model !== undefined) {
        start.model = model;
      }
      if (attachments !== undefined) {
        start.attachments = attachments;
      }
      // Absent without a repository: the agent then runs the turn with the default settings.
      if (configuration.kind === ResolutionKind.ready) {
        start.configuration = configuration.configuration;
      }
      this.#sendTurn(work, turn, start);
    }
  }

  /** Sends this running turn to its agent, then the stop that was asked meanwhile, if any. */
  #sendTurn(work: ConversationWork, turn: RunningTurn, start: ConfiguredTurn): void {
    let times = 1;
    if (work.lastGiven?.turnId === turn.turnId) {
      times = work.lastGiven.times + 1;
    }
    work.lastGiven = { turnId: turn.turnId, times };
    try {
      this.#gateway.start(work.agent, start, this.#listenerOf(work, turn));
    } catch (error: unknown) {
      log("error", "a turn could not be given to its agent", { error: errorName(error) });
      this.#onLost(work, turn, NOT_GIVEN_MESSAGE);
    }
    if (work.stopsWhileStarting.has(turn.turnId) && !turn.hasEnded) {
      turn.isStopRequested = true;
      this.#gateway.stop(work.agent, turn.turnId);
      this.#finishBeforeClosing(this.#store.requestStop(work.id, turn.turnId)).catch(
        (error: unknown) => {
          // The agent has it, or will: only a restart of the core would forget it.
          logStoreFailure(work, error, "stop not stored");
        },
      );
    }
  }

  /** Makes this turn the running one of its conversation. */
  #follow(work: ConversationWork, turnId: string): RunningTurn {
    const batcher = new TextBatcher((text, sequence) => {
      this.#record(work, turn, { kind: AgentEventKind.textDelta, text }, sequence);
    });
    const turn: RunningTurn = {
      turnId,
      batcher,
      question: undefined,
      hasEnded: false,
      waitingWrites: 0,
      hasFailedWrite: false,
      isStopRequested: false,
    };
    work.running = turn;
    return turn;
  }

  /** What the gateway tells about this turn. */
  #listenerOf(work: ConversationWork, turn: RunningTurn): TurnListener {
    return {
      onEvent: (event, sequence) => {
        this.#onEvent(work, turn, event, sequence);
      },
      onLost: (message) => {
        this.#onLost(work, turn, message);
      },
      onNotReceived: () => {
        this.#onNotReceived(work, turn);
      },
      onDetached: () => {
        refuseDelivery(turn.question, AGENT_AWAY);
      },
    };
  }

  /** Stores what an agent reports about its turn, in order, unless the turn has ended. */
  #onEvent(work: ConversationWork, turn: RunningTurn, event: AgentEvent, sequence: number): void {
    if (!turn.hasEnded) {
      if (event.kind === AgentEventKind.textDelta) {
        turn.batcher.add(event.text, sequence);
      } else {
        turn.batcher.flush();
        this.#record(work, turn, event, sequence);
      }
    }
  }

  /** Queues the write of what a turn reports, unless it has ended; fails a turn too far ahead of the store. */
  #record(work: ConversationWork, turn: RunningTurn, event: AgentEvent, sequence?: number): void {
    if (!turn.hasEnded) {
      // A final event passes: it is the last one, so nothing more can pile up.
      const isPastBound = turn.waitingWrites >= MAX_WAITING_EVENTS && !isFinalEvent(event);
      if (isPastBound) {
        this.#endTurn(turn);
        const kind = AgentEventKind.failed;
        void this.#append(work, turn, { kind, message: TOO_MANY_EVENTS_MESSAGE });
        this.#gateway.abandon(work.agent, turn.turnId);
      } else {
        const written = this.#append(work, turn, event, sequence);
        this.#followQuestion(turn, event, written);
        if (isFinalEvent(event)) {
          this.#endTurn(turn);
        }
      }
    }
  }

  /**
   * Opens or closes the turn's question when this event says so. The reply that the agent took is
   * confirmed once the event is written: until then, a failure of the store would lose its text.
   */
  #followQuestion(turn: RunningTurn, event: AgentEvent, written: Promise<boolean>): void {
    const open = turn.question;
    if (event.kind === AgentEventKind.questionAsked) {
      // Agents ask one question at a time; if one did not, the reply to the first would wait for ever.
      refuseDelivery(open);
      turn.question = openQuestion(event);
    } else if (
      event.kind === AgentEventKind.questionClosed &&
      open?.questionId === event.questionId
    ) {
      turn.question = undefined;
      // The agent has spoken: a write that takes long must not refuse the reply it took.
      clearTimeout(open.deliveryTimer);
      if (event.outcome === QuestionOutcome.answered) {
        void written.then((isWritten) => {
          if (isWritten) {
            open.delivery?.resolve();
          } else {
            refuseDelivery(open);
          }
        });
      } else {
        refuseDelivery(open);
      }
    }
  }

  /** Fails the turn and those that wait after it with this message, unless the turn has ended. */
  #onLost(work: ConversationWork, turn: RunningTurn, message: string): void {
    // Nothing waits once the turn has ended; the flush itself may end it, past the bound.
    turn.batcher.flush();
    if (!turn.hasEnded) {
      this.#endTurn(turn);
      void this.#enqueue(work, async () => {
        // Otherwise the store failed first: the turn is already abandoned.
        if (work.running === turn) {
          work.running = undefined;
          work.unrecordedFailure = message;
        }
        await this.#startNextTurn(work);
      });
    }
  }

  /**
   * Puts back in the queue a turn that its agent never received, then starts it again; stops it at once
   * if the user asked to, and fails it when it was given too many times.
   */
  #onNotReceived(work: ConversationWork, turn: RunningTurn): void {
    if (turn.isStopRequested) {
      this.#record(work, turn, { kind: AgentEventKind.stopped });
    } else if ((work.lastGiven?.times ?? 0) >= GIVES_MAX) {
      this.#onLost(work, turn, NOT_TAKEN_MESSAGE);
    } else if (!turn.hasEnded) {
      this.#endTurn(turn);
      // A stop asked from now on is for the turn that starts again.
      work.isStarting = true;
      void this.#enqueue(work, async () => {
        try {
          if (work.running === turn && !this.#isClosed) {
            await this.#writeWithRetries(work, () => this.#store.requeue(work.id, turn.turnId));
            work.running = undefined;
          }
        } catch (error: unknown) {
          logStoreFailure(work, error);
          this.#abandonTurns(work);
        }
        await this.#startNextTurn(work);
      });
    }
  }

  /**
   * Queues the write of an event of this turn, acknowledged once stored when its agent numbered it; a
   * final one makes room for the next turn. Never rejects: false when the event was not written.
   */
  #append(
    work: ConversationWork,
    turn: RunningTurn,
    event: AgentEvent,
    sequence?: number,
  ): Promise<boolean> {
    turn.waitingWrites += 1;
    return this.#enqueue(work, async () => {
      let isWritten = false;
      try {
        // An earlier event could not be stored: the answer would have a hole.
        if (work.running === turn && !turn.hasFailedWrite) {
          const stored = await this.#writeWithRetries(work, () =>
            this.#store.append(work.id, turn.turnId, event, sequence),
          );
          isWritten = stored !== undefined;
          if (stored !== undefined && stored !== ALREADY_STORED) {
            this.#publish(work, stored);
          }
          if (isWritten && sequence !== undefined) {
            this.#gateway.acknowledge(turn.turnId, sequence);
          }
          if (isFinalEvent(event)) {
            work.running = undefined;
            if (!isWritten) {
              // Ended without this service: the agent would keep its last event for ever.
              this.#gateway.abandon(work.agent, turn.turnId);
            }
            this.#askForNextTurn(work);
          } else if (!isWritten) {
            // The store ended the turn without this service: the agent must not work for nothing.
            this.#abandonTurns(work);
          }
        }
      } catch (error: unknown) {
        // Even once closed, when the turn stays the running one for the next core.
        turn.hasFailedWrite = true;
        logStoreFailure(work, error);
        this.#abandonTurns(work);
      } finally {
        turn.waitingWrites -= 1;
      }
      return isWritten;
    });
  }

  /**
   * After a write that failed for too long, or that may have been stored: stops the running turn, and
   * has the unfinished ones recorded as failed. Does nothing once closed: the next core goes on.
   */
  #abandonTurns(work: ConversationWork): void {
    if (!this.#isClosed) {
      const running = work.running;
      work.running = undefined;
      work.unrecordedFailure = STORE_FAILED_MESSAGE;
      this.#askForNextTurn(work);
      if (running !== undefined) {
        this.#endTurn(running);
        this.#gateway.abandon(work.agent, running.turnId);
      }
    }
  }

  /** Records the failure that waits, if any, unless closed; throws while the store is unavailable. */
  async #recordFailure(work: ConversationWork): Promise<void> {
    if (work.unrecordedFailure !== undefined && !this.#isClosed) {
      await this.#store.failUnfinished(work.unrecordedFailure, work.id);
      await this.#publishMissed(work);
      work.unrecordedFailure = undefined;
      clearTimeout(work.retryTimer);
      work.retryTimer = undefined;
    }
  }

  /** Tries again after the delay to record the failure; a retry already planned is enough. */
  #retryLater(work: ConversationWork): void {
    if (work.retryTimer === undefined && !this.#isClosed) {
      work.retryTimer = setTimeout(() => {
        work.retryTimer = undefined;
        this.#askForNextTurn(work);
      }, FAILURE_RETRY_DELAY_MS);
    }
  }

  /** Publishes an event that was just stored. */
  #publish(work: ConversationWork, event: ConversationEvent): void {
    work.lastNumber = event.number;
    this.#events.publish(work.id, event);
  }

  /** Publishes the stored events that were not, since a failed write may have been committed; gives them. */
  async #publishMissed(work: ConversationWork): Promise<ConversationEvent[]> {
    const published: ConversationEvent[] = [];
    let isUpToDate = false;
    while (!isUpToDate) {
      const events = await this.#store.eventsAfter(work.id, work.lastNumber, EVENTS_PAGE_SIZE);
      for (const event of events) {
        this.#publish(work, event);
      }
      published.push(...events);
      isUpToDate = events.length < EVENTS_PAGE_SIZE;
    }
    return published;
  }
}

/** This question as one that waits for its reply. */
function openQuestion({ questionId, questions }: StoredQuestion): OpenQuestion {
  return { questionId, questions, delivery: undefined, deliveryTimer: undefined };
}

/** Ends the wait of this conversation's messages for their agent, if any. */
function endWait(work: ConversationWork): void {
  clearTimeout(work.wait?.timer);
  work.wait = undefined;
}

/** Refuses the reply on its way to this question, if any; the question can then take another one. */
function refuseDelivery(question: OpenQuestion | undefined, reason = QUESTION_CLOSED): void {
  if (question?.delivery !== undefined) {
    clearTimeout(question.deliveryTimer);
    question.delivery.reject(new TurnRefusedError(reason));
    question.delivery = undefined;
  }
}

/**
 * True when there is one list for each question, of positions among its options: none twice, and
 * several only where allowed.
 */
function isFitting(choices: number[][], questions: Question[]): boolean {
  let fits = choices.length === questions.length;
  for (const [index, question] of questions.entries()) {
    const chosen = choices[index] ?? [];
    const isOffered = chosen.every((position) => question.options[position] !== undefined);
    const isRepeated = new Set(chosen).size < chosen.length;
    const isTooMany = chosen.length > 1 && !question.isMultiple;
    if (!isOffered || isRepeated || isTooMany) {
      fits = false;
    }
  }
  return fits;
}

/** The first line of the message that is not blank, trimmed and cut at the longest title. */
function titleOf(text: string): string {
  const firstLine = text.split(LINE_BREAK).find((line) => line.trim() !== "") ?? "";
  const line = firstLine.trim().replaceAll(NUL_CHARACTER, REPLACEMENT_CHARACTER);
  return cutText(line, TITLE_MAX_LENGTH);
}

/** True when the store says that this write did nothing, so that writing again cannot store it twice. */
function isCertainlyNotStored(error: unknown): boolean {
  const isNotStored = error instanceof StoreUnavailableError && !error.mayBeStored;
  return isNotStored || error instanceof AttachmentsRefusedError;
}

/** Logs a failure of the store: its code only, never the error's message, which could quote a text. */
function logStoreFailure(
  work: ConversationWork,
  error: unknown,
  message = "conversation not stored",
): void {
  let code = errorName(error);
  if (error instanceof StoreUnavailableError) {
    code = error.code;
  }
  log("warn", message, { conversationId: work.id, code });
}

/** The class of an error, without its message; "unknown" for anything else. */
function errorName(error: unknown): string {
  let name = "unknown";
  if (error instanceof Error) {
    name = error.name;
  }
  return name;
}
