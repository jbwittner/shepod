import {
  type AgentEvent,
  AgentEventKind,
  type CommandDetails,
  type Conversation,
  CONVERSATION_LIST_MAX,
  type ConversationEvent,
  ConversationEventKind,
  ConversationState,
  type TurnAttachment,
} from "@jbwittner/shepod-common";
import { Injectable } from "@nestjs/common";
import {
  Between,
  DataSource,
  type EntityManager,
  In,
  MoreThan,
  type SelectQueryBuilder,
} from "typeorm";

import { AttachmentsRefusedError } from "../attachments/attachment-store.ts";
import {
  ALREADY_STORED,
  type AppendResult,
  ConversationStore,
  type CreatedConversation,
  type NewConversation,
  type PendingDeletion,
  type QueuedTurn,
  type StartedTurn,
  type StoredQuestion,
  StoreUnavailableError,
  type UnfinishedConversation,
} from "../conversations/conversation-store.ts";
import {
  detailsOf,
  type EventContent,
  eventContentOf,
  shownContentOf,
  type StoredContent,
  turnStartedContent,
  type UserMessage,
} from "../conversations/event-content.ts";
import {
  AttachmentEntity,
  ConversationEntity,
  EventEntity,
  PendingDeletionEntity,
  TurnEntity,
  TurnState,
  type TurnStateValue,
} from "./entities.ts";
import { errorCode } from "./error-code.ts";
import { attachToConversation } from "./typeorm-attachment-store.ts";

/** Code of the calls made before open(), or after close(). */
const NOT_CONNECTED_CODE = "not_connected";

/** Code of the calls that Postgres did not answer in time. */
const TIMED_OUT_CODE = "timed_out";

/** Longest duration of a call once it has a connection: a silent database blocks no conversation. */
const CALL_TIMEOUT_MS = 5000;

/** Longest duration of the recovery at startup, which may wait for the last writes of another core. */
const RECOVERY_TIMEOUT_MS = 30_000;

/** Longest duration of the deletion of a conversation, which may be a long one. */
const DELETION_TIMEOUT_MS = 30_000;

/** Events deleted at once: the server cuts a query that is too long, not a transaction of several. */
const DELETED_EVENTS_AT_ONCE = 1000;

/** The states of a turn that still has to end. */
const UNFINISHED_STATES = [TurnState.queued, TurnState.running];

/** What LIKE does not read as itself. */
const LIKE_SPECIAL_CHARACTER = /[\\%_]/g;

/** The part of pg's client the store needs: end() breaks the connection, even during a query. */
type DatabaseClient = { end(): Promise<void> };

/** A message to add to the conversation of this id, which exists. */
type NewMessage = {
  id: string;
  turnId: string;
  text: string;
  model?: string | undefined;
  attachments?: string[] | undefined;
};

/** What UPDATE … RETURNING gives for the conversation whose event is numbered. */
type NumberedRow = { last_event_number: number };

/**
 * The conversations in Postgres. Every write locks its conversation first, a creation included: the
 * writes of one conversation follow each other, even one whose connection the core gave up. Every
 * call ends in time, and a connection whose call failed is never used again.
 */
@Injectable()
export class TypeormConversationStore extends ConversationStore {
  readonly #dataSource: DataSource;
  #isOpen = false;
  readonly #listeners: ((unfinished: UnfinishedConversation[]) => void)[] = [];
  readonly #closingListeners: (() => Promise<void>)[] = [];

  /** A store on this data source, closed until open(). */
  constructor(dataSource: DataSource) {
    super();
    this.#dataSource = dataSource;
  }

  /** Calls this listener each time the store opens, with what the last run left unfinished. */
  onOpen(listener: (unfinished: UnfinishedConversation[]) => void): void {
    this.#listeners.push(listener);
  }

  /** Calls this listener before the store closes, which waits for it: what it still writes is stored. */
  onClosing(listener: () => Promise<void>): void {
    this.#closingListeners.push(listener);
  }

  /** Reads what a previous run left unfinished, then accepts calls; stays closed if that fails. */
  async open(): Promise<void> {
    const unfinished = await this.#transaction(findUnfinished, RECOVERY_TIMEOUT_MS);
    this.#isOpen = true;
    // With no await in between: nobody may write before the listeners know these turns.
    for (const listener of this.#listeners) {
      listener(unfinished);
    }
  }

  /** Waits for its listeners, then refuses the calls that follow; to call before the data source closes. */
  async close(): Promise<void> {
    await Promise.all(this.#closingListeners.map((listener) => listener()));
    this.#isOpen = false;
  }

  /** Creates a conversation with its first message, as a turn that waits. */
  create(input: NewConversation): Promise<CreatedConversation> {
    return this.#whenOpen(async (manager) => {
      await lockConversation(manager, input.id);
      const now = new Date();
      await manager.insert(ConversationEntity, {
        id: input.id,
        agent: input.agent,
        title: input.title,
        lastEventNumber: 0,
        createdAt: now,
        updatedAt: now,
      });
      const event = await addMessage(manager, input);
      const conversation: Conversation = {
        id: input.id,
        agent: input.agent,
        title: input.title,
        state: ConversationState.idle,
        createdAt: now.toISOString(),
        updatedAt: event.at,
      };
      if (input.model !== undefined) {
        conversation.model = input.model;
      }
      return { conversation, event };
    });
  }

  /** The most recently active conversations, newest first, within the contract's limit. */
  list(): Promise<Conversation[]> {
    return this.#whenOpen(async (manager) => {
      const entities = await conversationQuery(manager)
        .orderBy("conversation.updatedAt", "DESC")
        .addOrderBy("conversation.id")
        .limit(CONVERSATION_LIST_MAX)
        .getMany();
      return entities.map(toConversation);
    });
  }

  /** The conversation with this id; undefined when there is none. */
  find(id: string): Promise<Conversation | undefined> {
    return this.#whenOpen(async (manager) => {
      let conversation: Conversation | undefined;
      const entity = await conversationQuery(manager)
        .where("conversation.id = :id", { id })
        .getOne();
      if (entity !== null) {
        conversation = toConversation(entity);
      }
      return conversation;
    });
  }

  /** Adds a message, as a turn that waits; its model, or none, becomes the conversation's. */
  addTurn(
    conversationId: string,
    turnId: string,
    text: string,
    model?: string,
    attachments: string[] = [],
  ): Promise<ConversationEvent | undefined> {
    return this.#whenOpen(async (manager) => {
      let event: ConversationEvent | undefined;
      // Locked before the conversation is looked for: a deletion stored meanwhile is then seen.
      await lockConversation(manager, conversationId);
      if (await manager.existsBy(ConversationEntity, { id: conversationId })) {
        event = await addMessage(manager, { id: conversationId, turnId, text, model, attachments });
      }
      return event;
    });
  }

  /** Deletes a conversation with all that it holds, and keeps that its agent has to do the same. */
  delete(conversationId: string): Promise<string | undefined> {
    return this.#whenOpen(
      async (manager) => {
        await lockConversation(manager, conversationId);
        const conversation = await manager.findOneBy(ConversationEntity, { id: conversationId });
        if (conversation !== null) {
          const { agent, lastEventNumber } = conversation;
          for (let first = 1; first <= lastEventNumber; first += DELETED_EVENTS_AT_ONCE) {
            const number = Between(first, first + DELETED_EVENTS_AT_ONCE - 1);
            await manager.delete(EventEntity, { conversationId, number });
          }
          await manager.delete(TurnEntity, { conversationId });
          await manager.delete(AttachmentEntity, { conversationId });
          await manager.delete(ConversationEntity, { id: conversationId });
          const requestedAt = new Date();
          await manager.insert(PendingDeletionEntity, { conversationId, agent, requestedAt });
        }
        return conversation?.agent;
      },
      { timeoutMs: DELETION_TIMEOUT_MS },
    );
  }

  /** The deletions that no agent confirmed, the oldest first. */
  pendingDeletions(): Promise<PendingDeletion[]> {
    return this.#whenOpen(
      async (manager) => {
        const entities = await manager.find(PendingDeletionEntity, {
          order: { requestedAt: "ASC" },
        });
        return entities.map(({ conversationId, agent }) => ({ conversationId, agent }));
      },
      { isRead: true },
    );
  }

  /** Forgets a deletion that this agent confirmed; does nothing when it is another one's. */
  forgetDeletion(conversationId: string, agent: string): Promise<void> {
    return this.#whenOpen(async (manager) => {
      await manager.delete(PendingDeletionEntity, { conversationId, agent });
    });
  }

  /** Marks the oldest queued turn running, with this commit and this process; undefined if one runs or none waits. */
  startNextTurn(
    conversationId: string,
    commit?: string,
    instanceId?: string,
  ): Promise<StartedTurn | undefined> {
    return this.#whenOpen(async (manager) => {
      let started: StartedTurn | undefined;
      await lockConversation(manager, conversationId);
      const isRunning = await manager.existsBy(TurnEntity, {
        conversationId,
        state: TurnState.running,
      });
      const next = await manager.findOne(TurnEntity, {
        where: { conversationId, state: TurnState.queued },
        order: { messageNumber: "ASC" },
      });
      if (!isRunning && next !== null) {
        const number = next.messageNumber;
        const message = await manager.findOneByOrFail(EventEntity, { conversationId, number });
        const hasHistory = await manager.existsBy(TurnEntity, {
          conversationId,
          state: TurnState.completed,
        });
        const content = turnStartedContent(commit);
        const event = await changeTurn(manager, next, TurnState.running, content);
        const given = { instanceId: instanceId ?? null, startedAt: new Date() };
        await manager.update(TurnEntity, { id: next.id }, given);
        started = { turnId: next.id, text: textOf(message.content), hasHistory, event };
        if (next.model !== null) {
          started.model = next.model;
        }
        const attachments = attachmentsOf(message.content);
        if (attachments !== undefined) {
          started.attachments = attachments;
        }
      }
      return started;
    });
  }

  /** The message that would start next; undefined when a turn runs or none waits. */
  nextQueuedTurn(conversationId: string): Promise<QueuedTurn | undefined> {
    const read = async (manager: EntityManager): Promise<QueuedTurn | undefined> => {
      let queued: QueuedTurn | undefined;
      const unfinished = await manager.find(TurnEntity, {
        where: { conversationId, state: In(UNFINISHED_STATES) },
        order: { messageNumber: "ASC" },
        take: 1,
      });
      // The running one is always the oldest.
      const next = unfinished[0];
      if (next?.state === TurnState.queued) {
        queued = { turnId: next.id };
        if (next.model !== null) {
          queued.model = next.model;
        }
      }
      return queued;
    };
    return this.#whenOpen(read, { isRead: true });
  }

  /** Puts back in the queue a running turn without any event of its agent. */
  requeue(conversationId: string, turnId: string): Promise<void> {
    return this.#whenOpen(async (manager) => {
      await lockConversation(manager, conversationId);
      const silent = { id: turnId, conversationId, state: TurnState.running, lastSequence: 0 };
      await manager.update(TurnEntity, silent, { state: TurnState.queued });
    });
  }

  /** Stores an event, once for each number of its agent; a final one also ends its turn. */
  append(
    conversationId: string,
    turnId: string,
    event: AgentEvent,
    sequence?: number,
  ): Promise<AppendResult> {
    return this.#whenOpen(async (manager) => {
      let stored: AppendResult;
      // Locked before the turn is read: a final event stored meanwhile is then seen.
      await lockConversation(manager, conversationId);
      const turn = await manager.findOneBy(TurnEntity, {
        id: turnId,
        conversationId,
        state: TurnState.running,
      });
      const isAlreadyStored = sequence !== undefined && sequence <= (turn?.lastSequence ?? 0);
      if (turn !== null && isAlreadyStored) {
        stored = ALREADY_STORED;
      } else if (turn !== null) {
        const state = stateAfter(event);
        stored = await changeTurn(manager, turn, state, eventContentOf(event), sequence);
      }
      return stored;
    });
  }

  /** Keeps that the user asked to stop this turn; does nothing when it is not running. */
  requestStop(conversationId: string, turnId: string): Promise<void> {
    return this.#whenOpen(async (manager) => {
      await lockConversation(manager, conversationId);
      const running = { id: turnId, conversationId, state: TurnState.running };
      await manager.update(TurnEntity, running, { isStopRequested: true });
    });
  }

  /** Cancels a message that waits; undefined, and nothing stored, when this turn does not wait. */
  cancelQueued(conversationId: string, turnId: string): Promise<ConversationEvent | undefined> {
    return this.#whenOpen(async (manager) => {
      let event: ConversationEvent | undefined;
      // Locked before the turn is read: a start stored meanwhile is then seen.
      await lockConversation(manager, conversationId);
      const turn = await manager.findOneBy(TurnEntity, {
        id: turnId,
        conversationId,
        state: TurnState.queued,
      });
      if (turn !== null) {
        const content: EventContent = { kind: ConversationEventKind.turnCancelled };
        event = await changeTurn(manager, turn, TurnState.cancelled, content);
      }
      return event;
    });
  }

  /** Cancels every message that waits, for the stop of this turn; gives their events, the newest message first. */
  cancelWaiting(conversationId: string, stopOf: string): Promise<ConversationEvent[]> {
    return this.#whenOpen(async (manager) => {
      const events: ConversationEvent[] = [];
      await lockConversation(manager, conversationId);
      const turns = await manager.find(TurnEntity, {
        where: { conversationId, state: TurnState.queued },
        // The page puts each text before what is written: the oldest message then ends up first.
        order: { messageNumber: "DESC" },
      });
      const content: EventContent = { kind: ConversationEventKind.turnCancelled, stopOf };
      for (const turn of turns) {
        events.push(await changeTurn(manager, turn, TurnState.cancelled, content));
      }
      return events;
    });
  }

  /** Fails the queued and running turns of this conversation. */
  failUnfinished(message: string, conversationId: string): Promise<ConversationEvent[]> {
    return this.#whenOpen((manager) => failUnfinishedTurns(manager, message, conversationId));
  }

  /** The events that follow this number, in order, at most this many. */
  eventsAfter(conversationId: string, number: number, limit: number): Promise<ConversationEvent[]> {
    return this.#whenOpen(
      async (manager) => {
        const entities = await manager.find(EventEntity, {
          where: { conversationId, number: MoreThan(number) },
          order: { number: "ASC" },
          take: limit,
        });
        return entities.map(toConversationEvent);
      },
      { isRead: true },
    );
  }

  /** What was kept of the command that starts with this event; undefined when it starts no tool. */
  commandDetails(conversationId: string, number: number): Promise<CommandDetails | undefined> {
    return this.#whenOpen(
      async (manager) => {
        let details: CommandDetails | undefined;
        const start = await manager.findOneBy(EventEntity, { conversationId, number });
        if (start?.content.kind === ConversationEventKind.toolStarted) {
          const end = await findToolEnd(manager, start, start.content.toolUseId);
          details = detailsOf(start.content, end?.content);
        }
        return details;
      },
      { isRead: true },
    );
  }

  /** The number of the conversation's last event; 0 when it has none. */
  lastEventNumber(conversationId: string): Promise<number> {
    return this.#whenOpen(async (manager) => {
      const entity = await manager.findOneBy(ConversationEntity, { id: conversationId });
      return entity?.lastEventNumber ?? 0;
    });
  }

  /**
   * Runs this work in a transaction, for 5 seconds at most unless said, or rejects when the store is not
   * open; a read never says that it may be stored.
   */
  async #whenOpen<Result>(
    work: (manager: EntityManager) => Promise<Result>,
    { isRead = false, timeoutMs = CALL_TIMEOUT_MS }: { isRead?: boolean; timeoutMs?: number } = {},
  ): Promise<Result> {
    if (!this.#isOpen || !this.#dataSource.isInitialized) {
      throw new StoreUnavailableError(NOT_CONNECTED_CODE, false);
    }
    return this.#transaction(work, timeoutMs, isRead);
  }

  /**
   * Runs this work in a transaction, for this long at most; any failure closes the connection, which
   * also cancels the transaction, and becomes a StoreUnavailableError, but the refusal of a file.
   */
  async #transaction<Result>(
    work: (manager: EntityManager) => Promise<Result>,
    timeoutMs: number,
    isRead = false,
  ): Promise<Result> {
    const queryRunner = this.#dataSource.createQueryRunner();
    let client: DatabaseClient;
    try {
      client = (await queryRunner.connect()) as DatabaseClient;
    } catch (error: unknown) {
      throw new StoreUnavailableError(errorCode(error), false);
    }
    let result: Result;
    let isCommitSent = false;
    const deadline = new AbortController();
    const timer = setTimeout(() => {
      deadline.abort();
      // The query in progress then fails, and the work with it.
      void client.end();
    }, timeoutMs);
    try {
      await queryRunner.startTransaction();
      result = await work(queryRunner.manager);
      isCommitSent = true;
      await queryRunner.commitTransaction();
    } catch (error: unknown) {
      // Never back to the pool: it may still hold a query or a transaction without an answer.
      void client.end();
      if (error instanceof AttachmentsRefusedError) {
        throw error;
      }
      // Only the code goes on: TypeORM's error holds the query and its parameters, texts included.
      let code = errorCode(error);
      if (deadline.signal.aborted) {
        code = TIMED_OUT_CODE;
      }
      throw new StoreUnavailableError(code, isCommitSent && !isRead);
    } finally {
      clearTimeout(timer);
      await queryRunner.release();
    }
    return result;
  }
}

/** Conversations with, for each, its running turn if any; the unique index allows only one. */
function conversationQuery(manager: EntityManager): SelectQueryBuilder<ConversationEntity> {
  return manager
    .createQueryBuilder(ConversationEntity, "conversation")
    .leftJoinAndMapOne(
      "conversation.runningTurn",
      TurnEntity,
      "turn",
      "turn.conversationId = conversation.id AND turn.state = :running",
      { running: TurnState.running },
    );
}

/**
 * Makes the other writes of this conversation wait for the end of this transaction. A lock on its id
 * and not on its row, which nobody else sees while the transaction that creates it is not committed.
 */
async function lockConversation(manager: EntityManager, conversationId: string): Promise<void> {
  await manager.query("SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text, 0))", [
    conversationId,
  ]);
}

/** Gives the next event number of this conversation; rejects when it is unknown. */
async function nextEventNumber(
  manager: EntityManager,
  conversationId: string,
  at: Date,
): Promise<number> {
  const result = await manager
    .createQueryBuilder()
    .update(ConversationEntity)
    .set({ lastEventNumber: () => "last_event_number + 1", updatedAt: at })
    .where("id = :id", { id: conversationId })
    .returning("last_event_number")
    .execute();
  const rows = result.raw as NumberedRow[];
  const row = rows[0];
  if (row === undefined) {
    throw new Error("unknown conversation");
  }
  return row.last_event_number;
}

/** Stores a user's message and its model, as a turn that waits; the message's number orders the turns. */
async function addMessage(manager: EntityManager, message: NewMessage): Promise<ConversationEvent> {
  const { id: conversationId, turnId, text, attachments = [] } = message;
  const at = new Date();
  // null and not undefined, which TypeORM would skip: the previous choice would stay.
  const model = message.model ?? null;
  const number = await nextEventNumber(manager, conversationId, at);
  await manager.insert(TurnEntity, {
    id: turnId,
    conversationId,
    messageNumber: number,
    state: TurnState.queued,
    model,
  });
  await manager.update(ConversationEntity, { id: conversationId }, { model });
  const content: UserMessage = { kind: ConversationEventKind.userMessage, text };
  if (attachments.length > 0) {
    content.attachments = await attachToConversation(manager, conversationId, attachments);
  }
  const event: EventEntity = { conversationId, number, turnId, at, content };
  await manager.insert(EventEntity, event);
  return toConversationEvent(event);
}

/** Gives a turn this state and stores the event that comes with it, with its number if its agent gave one. */
async function changeTurn(
  manager: EntityManager,
  turn: TurnEntity,
  state: TurnStateValue,
  content: StoredContent,
  sequence = turn.lastSequence,
): Promise<ConversationEvent> {
  const at = new Date();
  const { conversationId } = turn;
  const number = await nextEventNumber(manager, conversationId, at);
  if (state !== turn.state || sequence !== turn.lastSequence) {
    await manager.update(TurnEntity, { id: turn.id }, { state, lastSequence: sequence });
  }
  const event: EventEntity = { conversationId, number, turnId: turn.id, at, content };
  await manager.insert(EventEntity, event);
  return toConversationEvent(event);
}

/** Fails the queued and running turns of this conversation, oldest first. */
async function failUnfinishedTurns(
  manager: EntityManager,
  message: string,
  conversationId: string,
): Promise<ConversationEvent[]> {
  const events: ConversationEvent[] = [];
  await lockConversation(manager, conversationId);
  const turns = await manager.find(TurnEntity, {
    where: { conversationId, state: In(UNFINISHED_STATES) },
    order: { messageNumber: "ASC" },
  });
  for (const turn of turns) {
    const content: EventContent = { kind: ConversationEventKind.turnFailed, message };
    events.push(await changeTurn(manager, turn, TurnState.failed, content));
  }
  return events;
}

/** The conversations with a turn that runs or a message that waits, and what the core must know of them. */
async function findUnfinished(manager: EntityManager): Promise<UnfinishedConversation[]> {
  // Waits for the writes still in progress, such as the last ones of a core that was killed.
  await manager.query("LOCK TABLE turns IN SHARE ROW EXCLUSIVE MODE");
  const entities = await conversationQuery(manager)
    .where(
      `EXISTS (SELECT 1 FROM turns AS unfinished
        WHERE unfinished.conversation_id = conversation.id AND unfinished.state IN (:...unfinished))`,
      { unfinished: UNFINISHED_STATES },
    )
    .getMany();
  const conversations: UnfinishedConversation[] = [];
  for (const { id, agent, lastEventNumber, runningTurn } of entities) {
    const conversation: UnfinishedConversation = { id, agent, lastNumber: lastEventNumber };
    if (runningTurn !== undefined && runningTurn !== null) {
      const { lastSequence, isStopRequested, instanceId, startedAt } = runningTurn;
      conversation.running = { turnId: runningTurn.id, lastSequence, isStopRequested };
      if (instanceId !== null) {
        conversation.running.instanceId = instanceId;
      }
      if (startedAt !== null) {
        conversation.running.startedAt = startedAt;
      }
      const question = await findOpenQuestion(manager, runningTurn);
      if (question !== undefined) {
        conversation.running.question = question;
      }
    }
    conversations.push(conversation);
  }
  return conversations;
}

/** The last question of this turn, unless it is closed. */
async function findOpenQuestion(
  manager: EntityManager,
  turn: TurnEntity,
): Promise<StoredQuestion | undefined> {
  let question: StoredQuestion | undefined;
  // On the text: Postgres refuses to read a field of an event that holds a NUL character.
  const last = await manager
    .createQueryBuilder(EventEntity, "event")
    .where("event.conversationId = :conversationId", { conversationId: turn.conversationId })
    // For the index; an earlier turn may have asked after this message was written.
    .andWhere("event.number > :number", { number: turn.messageNumber })
    .andWhere("event.turnId = :turnId", { turnId: turn.id })
    .andWhere("(event.content::text LIKE :asked OR event.content::text LIKE :closed)", {
      asked: startOfContent(ConversationEventKind.questionAsked),
      closed: startOfContent(ConversationEventKind.questionClosed),
    })
    .orderBy("event.number", "DESC")
    .limit(1)
    .getOne();
  if (last?.content.kind === ConversationEventKind.questionAsked) {
    const { questionId, questions } = last.content;
    question = { questionId, questions };
  }
  return question;
}

/** The first event after this one, in its turn, that ends the tool of this id; null when there is none. */
async function findToolEnd(
  manager: EntityManager,
  start: EventEntity,
  toolUseId: string,
): Promise<EventEntity | null> {
  // On the text, as for a question: an output may hold a NUL character.
  return manager
    .createQueryBuilder(EventEntity, "event")
    .where("event.conversationId = :conversationId", { conversationId: start.conversationId })
    .andWhere("event.number > :number", { number: start.number })
    .andWhere("event.turnId = :turnId", { turnId: start.turnId })
    .andWhere("event.content::text LIKE :finished", {
      finished: startOfContent(ConversationEventKind.toolFinished, toolUseId),
    })
    .orderBy("event.number")
    .limit(1)
    .getOne();
}

/** The pattern of the events of this kind, and of this tool if any, as they are written: both come first. */
function startOfContent(kind: StoredContent["kind"], toolUseId?: string): string {
  const start = JSON.stringify({ kind, toolUseId }).slice(0, -1);
  return `${start.replaceAll(LIKE_SPECIAL_CHARACTER, String.raw`\$&`)}%`;
}

/** The state of a running turn once this event is stored: still running unless it is final. */
function stateAfter(event: AgentEvent): TurnStateValue {
  let state: TurnStateValue = TurnState.running;
  if (event.kind === AgentEventKind.completed) {
    state = TurnState.completed;
  } else if (event.kind === AgentEventKind.stopped) {
    state = TurnState.stopped;
  } else if (event.kind === AgentEventKind.failed) {
    state = TurnState.failed;
  }
  return state;
}

/** The text of a user's message; empty for any other event, which no turn points to. */
function textOf(content: StoredContent): string {
  let text = "";
  if (content.kind === ConversationEventKind.userMessage) {
    text = content.text;
  }
  return text;
}

/** The files of a user's message; undefined without any, and for any other event. */
function attachmentsOf(content: StoredContent): TurnAttachment[] | undefined {
  let attachments: TurnAttachment[] | undefined;
  if (content.kind === ConversationEventKind.userMessage) {
    attachments = content.attachments;
  }
  return attachments;
}

/** The front end's view of a stored conversation. */
function toConversation(entity: ConversationEntity): Conversation {
  const isRunning = entity.runningTurn !== undefined && entity.runningTurn !== null;
  const conversation: Conversation = {
    id: entity.id,
    agent: entity.agent,
    title: entity.title,
    state: isRunning ? ConversationState.running : ConversationState.idle,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
  if (entity.model !== null) {
    conversation.model = entity.model;
  }
  return conversation;
}

/** The front end's view of a stored event. */
function toConversationEvent(entity: EventEntity): ConversationEvent {
  return {
    number: entity.number,
    at: entity.at.toISOString(),
    turnId: entity.turnId,
    ...shownContentOf(entity.content),
  };
}
