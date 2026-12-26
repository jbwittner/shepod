import { randomUUID } from "node:crypto";
import { get, type IncomingMessage } from "node:http";
import { setImmediate, setTimeout as sleep } from "node:timers/promises";

import type { ConversationEvent } from "@jbwittner/shepod-common";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ALREADY_STORED, ConversationStore } from "../../src/conversations/conversation-store.ts";
import { EventStream } from "../../src/conversations/event-stream.ts";
import {
  type BrowserStream,
  followConversation,
  InMemoryConversationStore,
  newConversation,
  numbersOf,
  range,
  type RunningCore,
  signIn,
  startCore,
  startPostgres,
} from "../helpers.ts";

/** Longest wait for a real Postgres: starting a container takes a few seconds. */
const POSTGRES_TEST_TIMEOUT_MS = 120_000;

/** Longest text of an event: about seventy of them pass the 1 MiB a browser may be late. */
const LONG_TEXT = "a".repeat(16_000);

let core: RunningCore | undefined;
let postgres: StartedPostgreSqlContainer | undefined;
let browsers: BrowserStream[] = [];

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const browser of browsers) {
    browser.leave();
  }
  browsers = [];
  await core?.close();
  core = undefined;
  await postgres?.stop();
  postgres = undefined;
});

/** A conversation whose turn runs, on a core the test plays the agent of. */
type Followed = {
  running: RunningCore;
  store: ConversationStore;
  headers: Record<string, string>;
  id: string;
  /** Stores this many texts, without publishing them; gives their events. */
  append(count: number, text?: string): Promise<ConversationEvent[]>;
  /** Publishes these events to those who follow the conversation. */
  publish(events: ConversationEvent[]): void;
  /** Opens a browser on the conversation, after this event when given. */
  follow(lastEventId?: string): Promise<BrowserStream>;
  /** Number of those who follow a conversation now. */
  followers(): number;
};

/** Stores a conversation with 2 events in this core, its message and the start of its turn. */
async function prepare(running: RunningCore, store: ConversationStore): Promise<Followed> {
  const { id, turnId, ...input } = newConversation();
  await store.create({ id, turnId, ...input });
  await store.startNextTurn(id);
  const events = running.app.get(EventStream);
  const headers = await signIn(running);
  let followers = 0;
  const subscribe = events.subscribe.bind(events);
  vi.spyOn(events, "subscribe").mockImplementation((conversationId, listener) => {
    const unsubscribe = subscribe(conversationId, listener);
    let isFollowing = true;
    followers += 1;
    return () => {
      unsubscribe();
      if (isFollowing) {
        isFollowing = false;
        followers -= 1;
      }
    };
  });
  return {
    running,
    store,
    headers,
    id,
    append: async (count, text = "word"): Promise<ConversationEvent[]> => {
      const appended: ConversationEvent[] = [];
      for (let index = 0; index < count; index += 1) {
        const event = await store.append(id, turnId, { kind: "text_delta", text });
        if (event !== undefined && event !== ALREADY_STORED) {
          appended.push(event);
        }
      }
      return appended;
    },
    publish: (published): void => {
      for (const event of published) {
        events.publish(id, event);
      }
    },
    follow: async (lastEventId): Promise<BrowserStream> => {
      const browser = await followConversation(running, headers, id, lastEventId);
      browsers.push(browser);
      return browser;
    },
    followers: () => followers,
  };
}

/** Starts a core on an in-memory store, with a conversation of 2 events. */
async function startFollowed(): Promise<Followed & { store: InMemoryConversationStore }> {
  const store = new InMemoryConversationStore();
  core = await startCore({ conversationStore: store });
  return { ...(await prepare(core, store)), store };
}

/** Waits until nobody follows any conversation. */
async function waitForNoFollower(followed: Followed): Promise<void> {
  await vi.waitFor(() => {
    expect(followed.followers()).toBe(0);
  });
}

/** Runs this before and after each page the store reads, from the given one on, counted from 1. */
function aroundPages(
  store: ConversationStore,
  before: (page: number) => Promise<void>,
  after: (page: number) => Promise<void>,
): void {
  const eventsAfter = store.eventsAfter.bind(store);
  let page = 0;
  vi.spyOn(store, "eventsAfter").mockImplementation(async (id, number, limit) => {
    page += 1;
    const current = page;
    await before(current);
    const events = await eventsAfter(id, number, limit);
    await after(current);
    return events;
  });
}

/** Opens a browser that receives the headers and then reads nothing. */
function followWithoutReading(followed: Followed): Promise<IncomingMessage> {
  const url = `${followed.running.url}/api/conversations/${followed.id}/events`;
  return new Promise((resolve, reject) => {
    const request = get(url, { headers: followed.headers, agent: false }, (response) => {
      response.pause();
      response.on("error", () => {});
      resolve(response);
    });
    request.on("error", reject);
  });
}

describe("GET /api/conversations/<id>/events", () => {
  it("streams the past events, then the new ones, each with its number as its id", async () => {
    const followed = await startFollowed();
    const browser = await followed.follow();
    expect(browser.response.status).toBe(200);
    expect(browser.response.headers.get("content-type")).toBe("text/event-stream");
    expect(browser.response.headers.get("cache-control")).toBe("no-store");
    expect(browser.response.headers.get("x-accel-buffering")).toBe("no");
    expect(await browser.read(2)).toMatchObject([
      { number: 1, kind: "user_message", text: "Hello" },
      { number: 2, kind: "turn_started" },
    ]);
    const live = await followed.append(2, "line 1\nline 2");
    followed.publish(live);
    expect(await browser.read(2)).toEqual(live);
  });

  it("starts after the Last-Event-ID", async () => {
    const followed = await startFollowed();
    await followed.append(4);
    const browser = await followed.follow("3");
    expect(numbersOf(await browser.read(3))).toEqual([4, 5, 6]);
  });

  it("answers at once when nothing follows the Last-Event-ID, then streams the next event", async () => {
    const followed = await startFollowed();
    const browser = await followed.follow("2");
    expect(browser.response.status).toBe(200);
    followed.publish(await followed.append(1));
    expect(numbersOf(await browser.read(1))).toEqual([3]);
  });

  it.each(["abc", "-1", "1.5", "1 2", "3", "99999999999999999999999"])(
    "starts at 1 when the Last-Event-ID is %s, which no event of 2 has",
    async (lastEventId) => {
      const followed = await startFollowed();
      const browser = await followed.follow(lastEventId);
      expect(numbersOf(await browser.read(2))).toEqual([1, 2]);
      followed.publish(await followed.append(1));
      expect(numbersOf(await browser.read(1))).toEqual([3]);
    },
  );

  it("sends the events published during the replay once and in order", async () => {
    const followed = await startFollowed();
    await followed.append(998);
    // Around each page, one event is stored before it is read and another after, both published.
    const publishOne = async (): Promise<void> => {
      followed.publish(await followed.append(1));
    };
    aroundPages(followed.store, publishOne, publishOne);
    const browser = await followed.follow();
    // 3 pages, the last one short, so 6 events more than the 1000 first ones.
    expect(numbersOf(await browser.read(1006))).toEqual(range(1, 1006));
    followed.publish(await followed.append(1));
    expect(numbersOf(await browser.read(1))).toEqual([1007]);
  });

  it("loses nothing and repeats nothing when the browser reconnects in the middle", async () => {
    const followed = await startFollowed();
    followed.publish(await followed.append(3));
    const first = await followed.follow();
    const before = await first.read(4);
    first.leave();
    followed.publish(await followed.append(2));
    const second = await followed.follow("4");
    const after = await second.read(3);
    followed.publish(await followed.append(1));
    after.push(...(await second.read(1)));
    expect([...before, ...after]).toEqual(followed.store.storedEvents(followed.id));
  });

  it("replays several MiB in one stream, waiting for the browser", async () => {
    const followed = await startFollowed();
    await followed.append(600, LONG_TEXT);
    const browser = await followed.follow();
    expect(numbersOf(await browser.read(602))).toEqual(range(1, 602));
    followed.publish(await followed.append(1));
    expect(numbersOf(await browser.read(1))).toEqual([603]);
  });

  it("drops a browser more than 1 MiB late", async () => {
    const followed = await startFollowed();
    const late = await followWithoutReading(followed);
    expect(followed.followers()).toBe(1);
    // Several times what the network's own buffers hold, which the pauses let fill first.
    for (let index = 0; index < 1000 && followed.followers() > 0; index += 1) {
      followed.publish(await followed.append(1, LONG_TEXT));
      await setImmediate();
    }
    await waitForNoFollower(followed);
    late.destroy();
  });

  it("ends the stream when more than 1 MiB is published during the replay", async () => {
    const followed = await startFollowed();
    await followed.append(498);
    aroundPages(
      followed.store,
      async (page) => {
        if (page === 2) {
          followed.publish(await followed.append(70, LONG_TEXT));
        }
      },
      () => Promise.resolve(),
    );
    const browser = await followed.follow();
    expect(numbersOf(await browser.read(1000))).toEqual(range(1, 500));
    await waitForNoFollower(followed);
  });

  it("ends the stream when an event is missing, so that the browser asks for it", async () => {
    const followed = await startFollowed();
    const browser = await followed.follow();
    await browser.read(2);
    const appended = await followed.append(2);
    followed.publish(appended.slice(1));
    expect(await browser.read(1)).toEqual([]);
    const again = await followed.follow("2");
    expect(numbersOf(await again.read(2))).toEqual([3, 4]);
  });

  it("ends the stream when the store fails in the middle of the replay", async () => {
    const followed = await startFollowed();
    await followed.append(600);
    aroundPages(
      followed.store,
      (page) => {
        if (page === 2) {
          followed.store.failure = "before";
        }
        return Promise.resolve();
      },
      () => Promise.resolve(),
    );
    const browser = await followed.follow();
    expect(numbersOf(await browser.read(1000))).toEqual(range(1, 500));
    await waitForNoFollower(followed);
  });

  it("sends a keepalive every 15 s, and forgets the timer and the browser that leaves", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const followed = await startFollowed();
    const timersBefore = vi.getTimerCount();
    const browser = await followed.follow();
    await browser.read(2);
    expect(vi.getTimerCount()).toBe(timersBefore + 1);
    vi.advanceTimersByTime(14_999);
    followed.publish(await followed.append(1));
    expect(await browser.nextFrame()).toContain("id: 3");
    vi.advanceTimersByTime(1);
    expect(await browser.nextFrame()).toBe(": keepalive");
    browser.leave();
    await waitForNoFollower(followed);
    expect(vi.getTimerCount()).toBe(timersBefore);
  });

  it("forgets a browser that leaves before the first answer of the store", async () => {
    const followed = await startFollowed();
    const find = followed.store.find.bind(followed.store);
    let answer = (): void => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    vi.spyOn(followed.store, "find").mockImplementation(async (id) => {
      await held;
      return find(id);
    });
    const request = get(`${followed.running.url}/api/conversations/${followed.id}/events`, {
      headers: followed.headers,
    });
    request.on("error", () => {});
    await vi.waitFor(() => {
      expect(followed.followers()).toBe(1);
    });
    request.destroy();
    await waitForNoFollower(followed);
    answer();
  });

  it("ends the open streams at shutdown, which takes less than 1 s", async () => {
    const followed = await startFollowed();
    const browser = await followed.follow();
    await browser.read(2);
    const startedAt = Date.now();
    await followed.running.close();
    expect(Date.now() - startedAt).toBeLessThan(1000);
    expect(await browser.read(1)).toEqual([]);
    expect(followed.followers()).toBe(0);
  });

  it("shuts down in less than 1 s with a browser that reads nothing", async () => {
    const followed = await startFollowed();
    await followed.append(600, LONG_TEXT);
    const late = await followWithoutReading(followed);
    expect(followed.followers()).toBe(1);
    // Long enough for the replay to fill the network's buffers and wait for this browser.
    await sleep(300);
    const startedAt = Date.now();
    await followed.running.close();
    expect(Date.now() - startedAt).toBeLessThan(1000);
    late.destroy();
  });

  it("answers 503 to a browser that comes during the shutdown", async () => {
    const followed = await startFollowed();
    followed.running.app.get(EventStream).close();
    const browser = await followed.follow();
    expect(browser.response.status).toBe(503);
    await waitForNoFollower(followed);
  });

  it("streams the new events whatever the case of the id", async () => {
    const followed = await startFollowed();
    const { running, headers, id } = followed;
    const browser = await followConversation(running, headers, id.toUpperCase());
    browsers.push(browser);
    await browser.read(2);
    followed.publish(await followed.append(1));
    expect(numbersOf(await browser.read(1))).toEqual([3]);
  });

  it("answers 400, 401, 404 and 503 as normal responses, and keeps no follower", async () => {
    const followed = await startFollowed();
    const { running, headers, id, store } = followed;
    const statusOf = async (path: string, sent: Record<string, string>): Promise<number> => {
      const response = await fetch(`${running.url}/api/conversations/${path}/events`, {
        headers: sent,
      });
      expect(response.headers.get("content-type")).toContain("application/json");
      return response.status;
    };
    expect(await statusOf("not-a-uuid", headers)).toBe(400);
    expect(await statusOf(id, {})).toBe(401);
    expect(await statusOf(randomUUID(), headers)).toBe(404);
    store.failure = "before";
    expect(await statusOf(id, headers)).toBe(503);
    store.failure = "none";
    vi.spyOn(store, "eventsAfter").mockImplementation(() => {
      store.failure = "before";
      return store.list().then(() => []);
    });
    expect(await statusOf(id, headers)).toBe(503);
    await waitForNoFollower(followed);
  });

  it(
    "loses nothing and repeats nothing on Postgres, with more than one page and a reconnection",
    async () => {
      postgres = await startPostgres();
      core = await startCore({
        databaseHealth: undefined,
        conversationStore: undefined,
        databaseUrl: postgres.getConnectionUri(),
      });
      const store = core.app.get(ConversationStore);
      await vi.waitFor(() => store.list(), { timeout: 10_000 });
      const followed = await prepare(core, store);
      await followed.append(600);
      const publishOne = async (): Promise<void> => {
        followed.publish(await followed.append(1));
      };
      aroundPages(store, publishOne, publishOne);
      const first = await followed.follow();
      expect(numbersOf(await first.read(606))).toEqual(range(1, 606));
      first.leave();
      const second = await followed.follow("550");
      // One more page, with one event stored and published on each side of it.
      expect(numbersOf(await second.read(58))).toEqual(range(551, 608));
    },
    POSTGRES_TEST_TIMEOUT_MS,
  );
});
