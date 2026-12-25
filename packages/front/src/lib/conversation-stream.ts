import {
  type ConversationEvent,
  ConversationEventSchema,
  ConversationPath,
} from "@jbwittner/shepod-common";

import { readConversation, ReadStatus } from "./conversations.ts";
import { type Fetcher, readSession, SessionStatus } from "./session.ts";

/** How the stream goes: unreadable while an event breaks the contract, for good after a second try. */
export const StreamStatus = {
  open: "open",
  reconnecting: "reconnecting",
  unreadable: "unreadable",
} as const;

/** One of the values of StreamStatus. */
export type StreamStatusValue = (typeof StreamStatus)[keyof typeof StreamStatus];

/** The part of the browser's EventSource the stream uses, which tests fake. */
export type StreamSource = Pick<EventSource, "readyState" | "addEventListener" | "close">;

/** What a stream needs, and whom it tells what happens. */
export type StreamOptions = {
  createSource: (path: string) => StreamSource;
  fetcher: Fetcher;
  /** Called with each event; a source opened again gives them all again, from the first one. */
  onEvent: (event: ConversationEvent) => void;
  /** Called once the session has ended; the stream is then over. */
  onSignedOut: () => void;
  /** Called when the core does not know the conversation; the stream is then over. */
  onNotFound?: () => void;
  onStatus?: (status: StreamStatusValue) => void;
};

/** Delay before opening again a stream that the browser gave up, in milliseconds. */
const REOPEN_DELAY_MS = 3_000;

/** EventSource.CLOSED: the browser gave up and will not reconnect by itself. */
const SOURCE_CLOSED = 2;

/**
 * Follows the events of this conversation until the returned function is called, which closes the
 * stream and its timer: nothing is called after it, even for an answer that was on its way.
 */
export function openStream(id: string, options: StreamOptions): () => void {
  let isClosed = false;
  let source: StreamSource | undefined;
  let reopenTimer: ReturnType<typeof setTimeout> | undefined;
  /** Id of the event that could not be read: what follows it cannot be trusted until it is read. */
  let unreadableId: string | undefined;

  /** Connects a new source, which gives the events from the first one. */
  function connect(): void {
    const connected = options.createSource(ConversationPath.events(encodeURIComponent(id)));
    source = connected;
    /** True until the page left, or this source was closed on an event it could not read. */
    const isCurrent = (): boolean => !isClosed && source === connected;
    connected.addEventListener("open", () => {
      if (isCurrent() && unreadableId === undefined) {
        options.onStatus?.(StreamStatus.open);
      }
    });
    connected.addEventListener("message", (message) => {
      if (isCurrent()) {
        receive(message);
      }
    });
    connected.addEventListener("error", () => {
      if (isCurrent()) {
        options.onStatus?.(StreamStatus.reconnecting);
        // After a dropped stream the browser reconnects by itself; after another answer than 200,
        // it does not, and does not say which one it was.
        if (connected.readyState === SOURCE_CLOSED) {
          void recover();
        }
      }
    });
  }

  /**
   * Gives this event to the page. One that breaks the contract opens the stream again, but only once:
   * the core would give the same event for ever, and the page then waits to be reloaded.
   */
  function receive(message: MessageEvent<unknown>): void {
    const event = ConversationEventSchema.safeParse(parseJson(message.data));
    if (event.success) {
      options.onEvent(event.data);
      if (message.lastEventId === unreadableId) {
        unreadableId = undefined;
        options.onStatus?.(StreamStatus.open);
      }
    } else {
      const isSecondFailure = unreadableId !== undefined;
      unreadableId = message.lastEventId;
      source?.close();
      source = undefined;
      options.onStatus?.(StreamStatus.unreadable);
      if (!isSecondFailure) {
        reopenLater();
      }
    }
  }

  /** Finds out why the browser gave up: the session, the conversation, or a core to wait for. */
  async function recover(): Promise<void> {
    const session = await readSession(options.fetcher);
    let isUnknown = false;
    if (session.status === SessionStatus.signedIn) {
      const read = await readConversation(id, options.fetcher);
      isUnknown = read.status === ReadStatus.notFound;
    }
    if (!isClosed) {
      if (session.status === SessionStatus.signedOut) {
        options.onSignedOut();
      } else if (isUnknown) {
        options.onNotFound?.();
      } else {
        reopenLater();
      }
    }
  }

  /** Connects again after the delay. */
  function reopenLater(): void {
    reopenTimer = setTimeout(connect, REOPEN_DELAY_MS);
  }

  connect();
  return () => {
    isClosed = true;
    clearTimeout(reopenTimer);
    source?.close();
  };
}

/** The value this JSON text holds; undefined, which no contract accepts, when it is not JSON. */
function parseJson(data: unknown): unknown {
  let value: unknown;
  try {
    value = JSON.parse(String(data));
  } catch {
    // Not JSON: the value stays undefined.
  }
  return value;
}
