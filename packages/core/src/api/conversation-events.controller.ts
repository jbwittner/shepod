import type { ServerResponse } from "node:http";

import {
  type ConversationEvent,
  ConversationPath,
  HttpStatus,
  log,
} from "@jbwittner/shepod-common";
import {
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Res,
  ServiceUnavailableException,
  UseFilters,
} from "@nestjs/common";

import { ConversationStore, StoreUnavailableError } from "../conversations/conversation-store.ts";
import { EventStream } from "../conversations/event-stream.ts";
import { conversationIdOf } from "./conversation-id.ts";
import { StoreUnavailableFilter } from "./store-unavailable.filter.ts";

/** Name of the conversation's id in the route's path. */
const ID_PARAMETER = "id";

/** The header in which a browser that reconnects names the last event it received. */
const LAST_EVENT_ID_HEADER = "last-event-id";

/** The only form of a Last-Event-ID the core sent. */
const EVENT_NUMBER_PATTERN = /^\d+$/;

/** Headers of the stream: never cached, never held back by a proxy, on a connection that ends with it. */
const STREAM_HEADERS = {
  "content-type": "text/event-stream",
  "cache-control": "no-store",
  "x-accel-buffering": "no",
  connection: "close",
} as const;

/** Past events read from the store at once. */
const REPLAY_PAGE_SIZE = 500;

/** Delay between two keepalives, so that no proxy closes a stream where nothing happens. */
const KEEPALIVE_INTERVAL_MS = 15_000;

/** A comment of the SSE format, which browsers ignore. */
const KEEPALIVE_FRAME = ": keepalive\n\n";

/** Most bytes that wait for a slow browser, or for the end of its replay, before it must reconnect. */
const MAX_BACKLOG_BYTES = 1024 * 1024;

/** Longest wait for a browser to read what was already sent, once its stream ends. */
const FLUSH_TIMEOUT_MS = 500;

/** An event as the stream sends it. */
type Frame = { number: number; text: string; bytes: number };

/** The event stream of each conversation, as server-sent events. */
@Controller()
@UseFilters(StoreUnavailableFilter)
export class ConversationEventsController {
  readonly #store: ConversationStore;
  readonly #events: EventStream;

  /** A controller that replays the events of this store, then follows this stream. */
  constructor(store: ConversationStore, events: EventStream) {
    this.#store = store;
    this.#events = events;
  }

  /**
   * Streams the events after Last-Event-ID, or all of them, then the new ones until the browser leaves.
   * Before the stream starts: 400 for an invalid id, 404 for an unknown one, 503 without the store.
   */
  @Get(ConversationPath.events(`:${ID_PARAMETER}`))
  async follow(
    @Param(ID_PARAMETER) id: string,
    @Headers(LAST_EVENT_ID_HEADER) lastEventId: string | undefined,
    @Res() response: ServerResponse,
  ): Promise<void> {
    const conversationId = conversationIdOf(id);
    const follower = new Follower(response);
    // Before the first read, so that an event stored meanwhile is in the replay or waits after it.
    const unsubscribe = this.#events.subscribe(conversationId, {
      onEvent: (event) => {
        follower.receive(event);
      },
      onClose: () => {
        follower.finish();
      },
    });
    /** Forgets this browser: it left, its stream ended, or an error was answered. */
    const forget = (): void => {
      unsubscribe();
      follower.finish();
    };
    response.once("close", forget);
    if (response.destroyed) {
      // It left before this method was called: "close" will not come again.
      forget();
    }
    if ((await this.#store.find(conversationId)) === undefined) {
      throw new NotFoundException();
    }
    const lastStored = await this.#store.lastEventNumber(conversationId);
    follower.lastNumber = startingPoint(lastEventId, lastStored);
    let page = await this.#readPage(conversationId, follower);
    if (follower.hasFinished()) {
      throw new ServiceUnavailableException();
    }
    follower.open();
    try {
      await follower.replay(page);
      while (page.length === REPLAY_PAGE_SIZE && !follower.hasFinished()) {
        page = await this.#readPage(conversationId, follower);
        await follower.replay(page);
      }
      await follower.goLive();
    } catch (error: unknown) {
      logReplayFailure(conversationId, error);
      follower.finish();
    }
  }

  /** The next past events this follower has not received; fewer than a page when they are the last. */
  #readPage(conversationId: string, follower: Follower): Promise<ConversationEvent[]> {
    return this.#store.eventsAfter(conversationId, follower.lastNumber, REPLAY_PAGE_SIZE);
  }
}

/**
 * One browser's stream. It keeps the new events until the replay ends, and sends each number once,
 * in order. When it cannot go on, it ends: the browser then reconnects from the last event it received.
 */
class Follower {
  /** Number of the last event sent, or of the last one the browser already had. */
  lastNumber = 0;
  readonly #response: ServerResponse;
  #isLive = false;
  #isFinished = false;
  #waiting: Frame[] = [];
  #waitingBytes = 0;
  #keepaliveTimer: NodeJS.Timeout | undefined;
  /** Ends the wait for a slow browser, if there is one. */
  #onDrained: () => void = () => {};

  /** A follower that will write on this response, once open. */
  constructor(response: ServerResponse) {
    this.#response = response;
  }

  /** True once nothing more can be sent. */
  hasFinished(): boolean {
    return this.#isFinished;
  }

  /** Sends the headers at once, and starts the keepalive. */
  open(): void {
    this.#response.writeHead(HttpStatus.ok, STREAM_HEADERS);
    this.#response.flushHeaders();
    this.#response.on("drain", () => {
      this.#onDrained();
    });
    this.#keepaliveTimer = setInterval(() => {
      this.#write(KEEPALIVE_FRAME);
    }, KEEPALIVE_INTERVAL_MS);
  }

  /** Takes a new event: sent now, or after the replay if it is not over. */
  receive(event: ConversationEvent): void {
    const frame = frameOf(event);
    if (this.#isLive) {
      this.#sendNext(frame);
    } else if (!this.#isFinished) {
      this.#waiting.push(frame);
      this.#waitingBytes += frame.bytes;
      if (this.#waitingBytes > MAX_BACKLOG_BYTES) {
        this.finish();
      }
    }
  }

  /** Sends a page of past events at the browser's pace, then forgets those of them that also wait. */
  async replay(page: ConversationEvent[]): Promise<void> {
    for (const event of page) {
      this.#send(frameOf(event));
      await this.#drained();
    }
    while (this.#waiting[0] !== undefined && this.#waiting[0].number <= this.lastNumber) {
      this.#takeWaiting();
    }
  }

  /** Sends the events that wait, then each new one as it comes. */
  async goLive(): Promise<void> {
    let frame = this.#takeWaiting();
    while (frame !== undefined) {
      this.#sendNext(frame);
      await this.#drained();
      frame = this.#takeWaiting();
    }
    // Right after finding nothing left, without a pause during which an event could come.
    this.#isLive = true;
  }

  /** Ends the stream and its timer; the browser reconnects by itself. Does nothing the second time. */
  finish(): void {
    if (!this.#isFinished) {
      this.#isFinished = true;
      clearInterval(this.#keepaliveTimer);
      this.#waiting = [];
      this.#onDrained();
      const isStreaming = this.#response.headersSent && !this.#response.destroyed;
      if (isStreaming) {
        this.#response.end();
        // end() waits for the browser, which may never read: that would hold the shutdown.
        const flushTimer = setTimeout(() => {
          this.#response.destroy();
        }, FLUSH_TIMEOUT_MS);
        this.#response.once("close", () => {
          clearTimeout(flushTimer);
        });
      }
    }
  }

  /** Sends this event if it is the next one, ignores one already sent, and ends the stream if one is missing. */
  #sendNext(frame: Frame): void {
    const nextNumber = this.lastNumber + 1;
    if (frame.number === nextNumber) {
      this.#send(frame);
    } else if (frame.number > nextNumber) {
      this.finish();
    }
  }

  /** Sends this event, which becomes the last one. */
  #send(frame: Frame): void {
    this.#write(frame.text);
    this.lastNumber = frame.number;
  }

  /** Writes this text unless the stream has ended, and ends it when the browser is too late. */
  #write(text: string): void {
    if (!this.#isFinished) {
      this.#response.write(text);
      if (this.#response.writableLength > MAX_BACKLOG_BYTES) {
        this.finish();
      }
    }
  }

  /** Waits until a slow browser has read enough, or the stream has ended. */
  async #drained(): Promise<void> {
    if (!this.#isFinished && this.#response.writableNeedDrain) {
      await new Promise<void>((resolve) => {
        this.#onDrained = resolve;
      });
    }
  }

  /** Removes the oldest event that waits and gives it; undefined when none does. */
  #takeWaiting(): Frame | undefined {
    const frame = this.#waiting.shift();
    this.#waitingBytes -= frame?.bytes ?? 0;
    return frame;
  }
}

/** The SSE frame of an event; JSON escapes the line breaks, so that the data is a single line. */
function frameOf(event: ConversationEvent): Frame {
  const text = `id: ${event.number}\ndata: ${JSON.stringify(event)}\n\n`;
  return { number: event.number, text, bytes: Buffer.byteLength(text) };
}

/** The number after which the stream starts: 0 unless this Last-Event-ID names a stored event. */
function startingPoint(lastEventId: string | undefined, lastStored: number): number {
  let start = 0;
  if (lastEventId !== undefined && EVENT_NUMBER_PATTERN.test(lastEventId)) {
    const given = Number(lastEventId);
    if (given <= lastStored) {
      start = given;
    }
  }
  return start;
}

/** Logs why a replay stopped: a code only, since a message could quote an event. */
function logReplayFailure(conversationId: string, error: unknown): void {
  let code = "unknown";
  if (error instanceof StoreUnavailableError) {
    code = error.code;
  }
  log("warn", "conversation replay interrupted", { conversationId, code });
}
