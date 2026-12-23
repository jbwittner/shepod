import {
  type AgentProfile,
  type Configuration,
  type Conversation,
  type ConversationEvent,
  ConversationEventSchema,
  type Question,
} from "@jbwittner/shepod-common";

import {
  ConfigurationReader,
  type ConfigurationView,
  UNREAD_CONFIGURATION,
} from "../src/lib/configuration-reader.ts";
import { applyEvent, type ConversationView, EMPTY_VIEW } from "../src/lib/conversation-view.ts";
import type { Fetcher } from "../src/lib/session.ts";
import { type WorkspaceLists, WorkspaceReader } from "../src/lib/workspace-reader.ts";

/** A request a fake fetch received: its path, method and body. */
export type SentRequest = { path: string; method: string; body: string | undefined };

/** A fake fetch and the requests it received. */
export type FakeFetch = { fetcher: Fetcher; sent: SentRequest[] };

/** A fetch that answers every request with this status and JSON body, and records what it received. */
export function answering(status: number, body?: unknown): FakeFetch {
  return answeringInTurn([{ status, body }]);
}

/** An answer of a fake fetch: its status and JSON body. */
export type FakeAnswer = { status: number; body?: unknown };

/** A fetch that gives these answers in turn, then repeats the last one, and records what it received. */
export function answeringInTurn(answers: FakeAnswer[]): FakeFetch {
  const sent: SentRequest[] = [];
  const fetcher: Fetcher = (path, init) => {
    let text: string | undefined;
    if (typeof init?.body === "string") {
      text = init.body;
    }
    sent.push({ path, method: init?.method ?? "GET", body: text });
    const answer = answers[Math.min(sent.length, answers.length) - 1] ?? { status: 500 };
    let payload: string | null = null;
    if (answer.body !== undefined) {
      payload = JSON.stringify(answer.body);
    }
    return Promise.resolve(new Response(payload, { status: answer.status }));
  };
  return { fetcher, sent };
}

/** A fetch that fails like a core that cannot be reached. */
export function unreachable(): Fetcher {
  return () => Promise.reject(new TypeError("fetch failed"));
}

/** Identifiers of the turns that the tests of a conversation use. */
export const FIRST_TURN = "0b8f7c52-6d0e-4b53-9d3e-1f1f5a3c0001";
export const SECOND_TURN = "0b8f7c52-6d0e-4b53-9d3e-1f1f5a3c0002";

/** What an event says, without its number and its date. */
export type EventContent = ConversationEvent extends infer Event
  ? Event extends ConversationEvent
    ? Omit<Event, "number" | "at">
    : never
  : never;

/** The stored event of this number with this content. */
export function eventOf(number: number, content: EventContent): ConversationEvent {
  return ConversationEventSchema.parse({ number, at: "2026-12-21T10:00:00.000Z", ...content });
}

/** The view after these contents, numbered from 1. */
export function viewOf(contents: EventContent[]): ConversationView {
  let view = EMPTY_VIEW;
  for (const [index, content] of contents.entries()) {
    view = applyEvent(view, eventOf(index + 1, content));
  }
  return view;
}

/** Identifier of the conversation of the tests. */
export const CONVERSATION_ID = "6f1c1a52-0f0b-4b8e-8a53-0f7f5a3c0000";

/** An idle conversation with the agent "demo", with these fields instead. */
export function conversationOf(fields: Partial<Conversation> = {}): Conversation {
  return {
    id: CONVERSATION_ID,
    agent: "demo",
    title: "Hello",
    state: "idle",
    createdAt: "2026-12-21T10:00:00.000Z",
    updatedAt: "2026-12-21T10:00:00.000Z",
    ...fields,
  };
}

/** An EventSource whose answers the test gives; it records the path it was opened on. */
export class FakeSource extends EventTarget {
  readonly path: string;
  readyState = 0;

  /** A source that connects to this path. */
  constructor(path: string) {
    super();
    this.path = path;
  }

  /** The core answers: the stream is open. */
  open(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  /** The core sends this stored event, or this raw data under this number. */
  send(number: number, data: unknown): void {
    let text = data;
    if (typeof data !== "string") {
      text = JSON.stringify(data);
    }
    this.dispatchEvent(new MessageEvent("message", { data: text, lastEventId: String(number) }));
  }

  /** The stream breaks and the browser reconnects by itself. */
  drop(): void {
    this.readyState = 0;
    this.dispatchEvent(new Event("error"));
  }

  /** The core answers something else than 200: the browser gives up. */
  fail(): void {
    this.readyState = 2;
    this.dispatchEvent(new Event("error"));
  }

  /** The page closes the source. */
  close(): void {
    this.readyState = 2;
  }
}

/** A workspace reader, the lists it gave to show, and how many times it said that the session has ended. */
export type FakeWorkspace = {
  reader: WorkspaceReader;
  shown: WorkspaceLists[];
  signedOut: { count: number };
};

/** A reader of a core that gives each path its answer, which the test may change; 500 for another path. */
export function readerOf(answers: Record<string, FakeAnswer>): FakeWorkspace {
  const shown: WorkspaceLists[] = [];
  const signedOut = { count: 0 };
  const reader = new WorkspaceReader({
    fetcher: (path, init) => {
      const answer = answers[path] ?? { status: 500 };
      return answering(answer.status, answer.body).fetcher(path, init);
    },
    onRead: (lists) => {
      shown.push(lists);
    },
    onSignedOut: () => {
      signedOut.count += 1;
      return Promise.resolve();
    },
  });
  return { reader, shown, signedOut };
}

/** A commit, of which the page shows the first seven characters. */
export const COMMIT = "3f2a91c0000000000000000000000000000000ab";

/** A configuration read in a repository, with one agent, and these fields instead. */
export function configurationOf(fields: Partial<Configuration> = {}): Configuration {
  return {
    repository: { url: "https://github.com/me/my-shepod-config.git", branch: "main" },
    version: { commit: COMMIT, readAt: "2026-12-22T10:00:00.000Z" },
    lastCheck: { at: "2026-12-22T10:00:00.000Z" },
    agents: [{ name: "demo", isKnown: true, skillFolders: [] }],
    skills: [{ folder: "skills/java", name: "java", description: "How to java", users: [] }],
    ...fields,
  };
}

/** A core whose answers wait until the test gives them, in any order. */
export class SlowCore {
  private readonly waiting: { path: string; answer: (response: Response) => void }[] = [];

  /** The fetch of the page. */
  readonly fetcher: Fetcher = (path) =>
    new Promise((resolve) => {
      this.waiting.push({ path, answer: resolve });
    });

  /** Answers the oldest request on this path that waits, or the newest one, and lets the page read it. */
  async answer(path: string, body: unknown, order: "oldest" | "newest" = "oldest"): Promise<void> {
    const requests = this.waiting.filter((request) => request.path === path);
    const request = order === "oldest" ? requests[0] : requests.at(-1);
    if (request === undefined) {
      throw new Error(`nothing waits on ${path}`);
    }
    this.waiting.splice(this.waiting.indexOf(request), 1);
    request.answer(new Response(JSON.stringify(body), { status: 200 }));
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

/** A reader of the configuration, and what the page shows of it now. */
export function configurationReaderOf(fetcher: Fetcher): {
  reader: ConfigurationReader;
  page: { view: ConfigurationView };
} {
  const page = { view: UNREAD_CONFIGURATION };
  const reader = new ConfigurationReader({
    fetcher,
    onChange: (view) => {
      page.view = view;
    },
  });
  return { reader, page };
}

/** The configuration of a later version than configurationOf()'s, with these fields instead. */
export function laterConfigurationOf(fields: Partial<Configuration> = {}): Configuration {
  const version = { commit: "b".repeat(40), readAt: "2026-12-22T11:00:00.000Z" };
  return configurationOf({ version, ...fields });
}

/** What an agent of this name receives, with this SOUL.md. */
export function profileOf(name: string, soul: string): AgentProfile {
  return {
    name,
    settings: { provider: "claude", model: "claude-opus-5-6", effort: "high", permissions: "all" },
    soul,
    skills: [],
    subagents: [],
  };
}

/** Identifiers of the question of the tests, and of the one asked after it. */
export const QUESTION_ID = "0b8f7c52-6d0e-4b53-9d3e-1f1f5a3c0003";
export const NEXT_QUESTION_ID = "0b8f7c52-6d0e-4b53-9d3e-1f1f5a3c0004";

/** A question with one choice to take among "Red" and "Blue", with these fields instead. */
export function questionOf(fields: Partial<Question> = {}): Question {
  return {
    question: "Which color?",
    header: "Color",
    isMultiple: false,
    options: [
      { label: "Red", description: "Warm" },
      { label: "Blue", description: "Cold" },
    ],
    ...fields,
  };
}
