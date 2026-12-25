import type { ConversationEvent } from "@jbwittner/shepod-common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openStream, type StreamSource } from "../../src/lib/conversation-stream.ts";
import type { Fetcher } from "../../src/lib/session.ts";
import {
  answering,
  answeringInTurn,
  CONVERSATION_ID,
  conversationOf,
  eventOf,
  FakeSource,
  FIRST_TURN,
  unreachable,
} from "../helpers.ts";

const SIGNED_IN = { status: 200, body: { actor: { name: "owner" } } };
const RETRY_DELAY_MS = 3_000;

const FIRST = eventOf(1, { kind: "user_message", turnId: FIRST_TURN, text: "Hello" });
const SECOND = eventOf(2, { kind: "turn_started", turnId: FIRST_TURN });

/** An open stream, the sources it created, and what it told the page. */
type Opened = {
  close: () => void;
  sources: FakeSource[];
  latest: () => FakeSource;
  events: ConversationEvent[];
  statuses: string[];
  onSignedOut: ReturnType<typeof vi.fn<() => void>>;
  onNotFound: ReturnType<typeof vi.fn<() => void>>;
};

/** Opens the stream of the tests' conversation, with this fetch. */
function start(fetcher: Fetcher): Opened {
  const sources: FakeSource[] = [];
  const events: ConversationEvent[] = [];
  const statuses: string[] = [];
  const onSignedOut = vi.fn<() => void>();
  const onNotFound = vi.fn<() => void>();
  const close = openStream(CONVERSATION_ID, {
    createSource: (path) => {
      const source = new FakeSource(path);
      sources.push(source);
      // An EventTarget takes the same listeners, but its type does not know the "message" event.
      return source as unknown as StreamSource;
    },
    fetcher,
    onEvent: (event) => events.push(event),
    onStatus: (status) => statuses.push(status),
    onSignedOut,
    onNotFound,
  });
  const latest = (): FakeSource => {
    const source = sources.at(-1);
    if (source === undefined) {
      throw new Error("no source was created");
    }
    return source;
  };
  return { close, sources, latest, events, statuses, onSignedOut, onNotFound };
}

/** Lets the answers of the fake fetch arrive, without any time passing. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe("openStream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("follows the conversation's events", () => {
    const stream = start(unreachable());
    stream.latest().open();
    stream.latest().send(1, FIRST);
    stream.latest().send(2, SECOND);
    expect(stream.latest().path).toBe(`/api/conversations/${CONVERSATION_ID}/events`);
    expect(stream.events).toEqual([FIRST, SECOND]);
    expect(stream.statuses).toEqual(["open"]);
  });

  it("lets the browser reconnect by itself after a dropped stream", async () => {
    const core = answering(200);
    const stream = start(core.fetcher);
    stream.latest().open();
    stream.latest().drop();
    await vi.advanceTimersByTimeAsync(10 * RETRY_DELAY_MS);
    expect(stream.sources).toHaveLength(1);
    expect(core.sent).toEqual([]);
    expect(stream.statuses).toEqual(["open", "reconnecting"]);
    stream.latest().open();
    expect(stream.statuses).toEqual(["open", "reconnecting", "open"]);
  });

  it("reads the session once the browser gave up, and says that it has ended", async () => {
    const core = answering(401);
    const stream = start(core.fetcher);
    stream.latest().fail();
    await vi.advanceTimersByTimeAsync(10 * RETRY_DELAY_MS);
    expect(core.sent.map((request) => request.path)).toEqual(["/api/session"]);
    expect(stream.onSignedOut).toHaveBeenCalledTimes(1);
    expect(stream.sources).toHaveLength(1);
  });

  it("reopens 3 s after the browser gave up, while the visitor is signed in", async () => {
    const core = answeringInTurn([SIGNED_IN, { status: 200, body: conversationOf() }]);
    const stream = start(core.fetcher);
    stream.latest().fail();
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS - 1);
    expect(stream.sources).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(stream.sources).toHaveLength(2);
    expect(stream.onSignedOut).not.toHaveBeenCalled();
    stream.latest().send(1, FIRST);
    expect(stream.events).toEqual([FIRST]);
  });

  it("goes on trying every 3 s while the core cannot be reached", async () => {
    const stream = start(unreachable());
    for (const count of [2, 3, 4]) {
      stream.latest().fail();
      await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
      expect(stream.sources).toHaveLength(count);
    }
    expect(stream.onSignedOut).not.toHaveBeenCalled();
    expect(stream.onNotFound).not.toHaveBeenCalled();
  });

  it("stops for good when the core does not know the conversation", async () => {
    const core = answeringInTurn([SIGNED_IN, { status: 404 }]);
    const stream = start(core.fetcher);
    stream.latest().fail();
    await vi.advanceTimersByTimeAsync(10 * RETRY_DELAY_MS);
    expect(stream.onNotFound).toHaveBeenCalledTimes(1);
    expect(stream.sources).toHaveLength(1);
    expect(core.sent).toHaveLength(2);
  });

  it.each([
    ["not JSON", "{"],
    ["not an event of the contract", { ...SECOND, kind: "unheard_of" }],
  ])("reopens on an event that is %s, and gives nothing that follows it", async (_case, data) => {
    const stream = start(unreachable());
    const broken = stream.latest();
    broken.open();
    broken.send(1, FIRST);
    broken.send(2, data);
    broken.send(3, eventOf(3, { kind: "text", turnId: FIRST_TURN, text: "Shifted" }));
    expect(broken.readyState).toBe(2);
    expect(stream.events).toEqual([FIRST]);
    expect(stream.statuses).toEqual(["open", "unreadable"]);
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    expect(stream.sources).toHaveLength(2);
  });

  it("stays unreadable until the event that could not be read is", async () => {
    const stream = start(unreachable());
    stream.latest().open();
    stream.latest().send(2, "{");
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    stream.latest().open();
    stream.latest().send(1, FIRST);
    expect(stream.statuses.at(-1)).toBe("unreadable");
    stream.latest().send(2, SECOND);
    expect(stream.statuses.at(-1)).toBe("open");
  });

  it("stops for good when the same event cannot be read twice, and stays unreadable", async () => {
    const stream = start(unreachable());
    for (const count of [1, 2]) {
      expect(stream.sources).toHaveLength(count);
      stream.latest().open();
      stream.latest().send(1, FIRST);
      stream.latest().send(2, "{");
      await vi.advanceTimersByTimeAsync(10 * RETRY_DELAY_MS);
    }
    expect(stream.sources).toHaveLength(2);
    expect(stream.latest().readyState).toBe(2);
    expect(stream.statuses.at(-1)).toBe("unreadable");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops too when the core went away between the two readings of the event", async () => {
    const stream = start(unreachable());
    stream.latest().open();
    stream.latest().send(1, "{");
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    stream.latest().fail();
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    expect(stream.sources).toHaveLength(3);
    stream.latest().send(1, "{");
    await vi.advanceTimersByTimeAsync(10 * RETRY_DELAY_MS);
    expect(stream.sources).toHaveLength(3);
    expect(stream.statuses.at(-1)).toBe("unreadable");
  });

  it("tries once again for a later event, once the one that could not be read is", async () => {
    const stream = start(unreachable());
    stream.latest().send(1, "{");
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    stream.latest().send(1, FIRST);
    stream.latest().send(2, "{");
    await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    expect(stream.sources).toHaveLength(3);
  });

  it("closes its source, and gives nothing more, once the page left", () => {
    const stream = start(unreachable());
    stream.latest().open();
    stream.close();
    expect(stream.latest().readyState).toBe(2);
    stream.latest().send(1, FIRST);
    stream.latest().drop();
    expect(stream.events).toEqual([]);
    expect(stream.statuses).toEqual(["open"]);
  });

  it("does not reopen when the page left during the 3 s", async () => {
    const stream = start(unreachable());
    stream.latest().fail();
    await settle();
    stream.close();
    await vi.advanceTimersByTimeAsync(10 * RETRY_DELAY_MS);
    expect(stream.sources).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores an answer about the session that comes after the page left", async () => {
    let answer = (_response: Response): void => {};
    const late: Fetcher = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const stream = start(late);
    stream.latest().fail();
    stream.close();
    answer(new Response(null, { status: 401 }));
    await vi.advanceTimersByTimeAsync(10 * RETRY_DELAY_MS);
    expect(stream.onSignedOut).not.toHaveBeenCalled();
    expect(stream.sources).toHaveLength(1);
  });
});
