import {
  type AccountQuota,
  type AgentProfile,
  type AgentSummary,
  type ApiError,
  type Attachment,
  type ChangedFileName,
  type Changes,
  type CommandDetails,
  type Configuration,
  type Conversation,
  type ConversationEvent,
  ConversationEventSchema,
  ConversationPath,
  type FileDiff,
  type Loss,
  type Question,
} from "@jbwittner/shepod-common";

import { AttachmentUploads, type Upload } from "../src/lib/attachment-uploads.ts";
import { ChangesReader, type ChangesView, UNREAD_CHANGES } from "../src/lib/changes-reader.ts";
import { ChoiceForm, type ChoiceView, emptyChoice } from "../src/lib/choice-form.ts";
import { CLOSED_COMMAND, CommandReader, type CommandView } from "../src/lib/command-reader.ts";
import {
  ConfigurationReader,
  type ConfigurationView,
  UNREAD_CONFIGURATION,
} from "../src/lib/configuration-reader.ts";
import {
  ConversationDeletion,
  type DeletionView,
  UNCHECKED_DELETION,
} from "../src/lib/conversation-deletion.ts";
import type { StreamSource } from "../src/lib/conversation-stream.ts";
import { applyEvent, type ConversationView, EMPTY_VIEW } from "../src/lib/conversation-view.ts";
import type { AgentGroup } from "../src/lib/conversations.ts";
import { CLOSED_DIFF, DiffReader, type DiffView } from "../src/lib/diff-reader.ts";
import { DraftKeeper } from "../src/lib/draft-keeper.ts";
import type { DraftStorage } from "../src/lib/draft-store.ts";
import { DraftUploads } from "../src/lib/draft-uploads.ts";
import { type AgentChoice, NewConversation } from "../src/lib/new-conversation.ts";
import {
  type ConversationPage,
  OpenConversation,
  UNREAD_PAGE,
} from "../src/lib/open-conversation.ts";
import { PendingCancels } from "../src/lib/pending-cancels.ts";
import type { Fetcher } from "../src/lib/session.ts";
import { SignOutState } from "../src/lib/sign-out-state.ts";
import { VisiblePoller } from "../src/lib/visible-poller.ts";
import type { Workspace } from "../src/lib/workspace.ts";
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

/** A file that the core has, with an identifier of its own, with these fields instead. */
export function attachmentOf(fields: Partial<Attachment> = {}): Attachment {
  return {
    id: crypto.randomUUID(),
    name: "server.log",
    mediaType: "application/octet-stream",
    size: 7,
    ...fields,
  };
}

/** The uploads of a tab whose drafts have no file. */
export function draftUploadsOf(): DraftUploads {
  return new DraftUploads(unreachable(), () => {});
}

/** The files waiting to be sent, and what the page shows and gets of them. */
export type FakeUploads = {
  uploads: AttachmentUploads;
  /** What the page shows now. */
  page: { shown: Upload[] };
  /** The files that the message has, those of the test first. */
  attached: Attachment[];
  /** The files that came once the input had left the screen. */
  unseen: Attachment[];
  /** Takes the input off the screen. */
  leave: () => void;
};

/** The uploads of a message that has these files already, with an input that shows them. */
export function uploadsOf(fetcher: Fetcher, attached: Attachment[] = []): FakeUploads {
  const page: FakeUploads["page"] = { shown: [] };
  const unseen: Attachment[] = [];
  const uploads = new AttachmentUploads({
    fetcher,
    onUnseen: (attachment) => {
      unseen.push(attachment);
    },
  });
  const leave = uploads.open({
    attached: () => attached,
    onChange: (shown) => {
      page.shown = shown;
    },
    onUploaded: (attachment) => {
      attached.push(attachment);
    },
  });
  return { uploads, page, attached, unseen, leave };
}

/** Identifiers of the turns that the tests of a conversation use. */
export const FIRST_TURN = "0b8f7c52-6d0e-4b53-9d3e-1f1f5a3c0001";
export const SECOND_TURN = "0b8f7c52-6d0e-4b53-9d3e-1f1f5a3c0002";
export const THIRD_TURN = "0b8f7c52-6d0e-4b53-9d3e-1f1f5a3c0003";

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

/** The quota of a Claude account that one agent uses, 42% of its five hours, with these fields instead. */
export function quotaOf(fields: Partial<AccountQuota> = {}): AccountQuota {
  return {
    provider: "claude-code",
    agents: ["demo"],
    windows: [{ minutes: 300, usedPercent: 42, readAt: "2026-12-27T12:00:00.000Z" }],
    ...fields,
  };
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

  /** Answers the oldest request on this path, or the newest one, and lets the page read it; undefined is no body. */
  async answer(
    path: string,
    body: unknown,
    order: "oldest" | "newest" = "oldest",
    status = 200,
  ): Promise<void> {
    const requests = this.waiting.filter((request) => request.path === path);
    const request = order === "oldest" ? requests[0] : requests.at(-1);
    if (request === undefined) {
      throw new Error(`nothing waits on ${path}`);
    }
    this.waiting.splice(this.waiting.indexOf(request), 1);
    let payload: string | null = null;
    if (body !== undefined) {
      payload = JSON.stringify(body);
    }
    request.answer(new Response(payload, { status }));
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

/** The path of the details of the command that starts with the third event of the conversation. */
export const COMMAND_PATH = `/api/conversations/${CONVERSATION_ID}/commands/3`;

/** What the core kept of a command that ended. */
export const COMMAND_DETAILS: CommandDetails = {
  command: { start: "ls -l", omitted: 0, end: "" },
  output: { start: "a.txt", omitted: 0, end: "" },
  exitCode: 0,
};

/** A reader of the command that starts with the third event, and what the page shows of it now. */
export function commandReaderOf(fetcher: Fetcher): {
  reader: CommandReader;
  page: { view: CommandView };
} {
  const page = { view: CLOSED_COMMAND };
  const reader = new CommandReader({
    conversationId: CONVERSATION_ID,
    number: 3,
    fetcher,
    onChange: (view) => {
      page.view = view;
    },
  });
  return { reader, page };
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
    settings: { effort: "high" },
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

/** An agent named "demo" that can take a message, with these fields instead. */
export function agentOf(fields: Partial<AgentSummary> = {}): AgentSummary {
  return { name: "demo", state: "online", models: [], ...fields };
}

/** The workspace of a page, whose lists the test changes; it counts what the page asked of it. */
export class FakeSharedLists implements Workspace {
  agents: AgentSummary[] | undefined = [agentOf()];
  conversations: Conversation[] = [conversationOf()];
  refreshCount = 0;
  leaveCount = 0;

  /** Counts a new read of the lists. */
  refresh = (): Promise<void> => {
    this.refreshCount += 1;
    return Promise.resolve();
  };

  /** Counts a departure to the sign-in page. */
  leave = (): Promise<void> => {
    this.leaveCount += 1;
    return Promise.resolve();
  };
}

/** The page of a conversation, with its fake stream and frames, which the test moves on. */
export class FakeConversationPage {
  readonly conversation: OpenConversation;
  readonly workspace = new FakeSharedLists();
  readonly sources: FakeSource[] = [];
  /** What the page shows now. */
  page: ConversationPage = UNREAD_PAGE;
  /** How many times the core took what was sent. */
  takenCount = 0;
  /** The texts given back to the input, in order. */
  readonly takenBack: string[] = [];
  /** The files given back with each of them. */
  readonly takenBackFiles: Attachment[][] = [];
  /** For each of them, whether a stop gave it. */
  readonly areFromStop: boolean[] = [];
  /** The frames asked for and neither shown nor cancelled, by their number. */
  readonly frames = new Map<number, () => void>();
  private frameCount = 0;

  /** The page of this conversation, which nothing follows yet, with this fetch and the cancels of its tab. */
  constructor(fetcher: Fetcher, id: string = CONVERSATION_ID, cancels = new PendingCancels()) {
    this.conversation = new OpenConversation({
      id,
      cancels,
      fetcher,
      createSource: (path) => {
        const source = new FakeSource(path);
        this.sources.push(source);
        // An EventTarget takes the same listeners, but its type does not know the "message" event.
        return source as unknown as StreamSource;
      },
      requestFrame: (show) => {
        this.frameCount += 1;
        this.frames.set(this.frameCount, show);
        return this.frameCount;
      },
      cancelFrame: (frame) => {
        this.frames.delete(frame);
      },
      workspace: this.workspace,
      onChange: (page) => {
        this.page = page;
      },
      onTaken: () => {
        this.takenCount += 1;
      },
      onTakenBack: ({ text, attachments = [] }, isFromStop) => {
        this.takenBack.push(text);
        this.takenBackFiles.push(attachments);
        this.areFromStop.push(isFromStop);
      },
    });
  }

  /** The last source opened. */
  get source(): FakeSource {
    const source = this.sources.at(-1);
    if (source === undefined) {
      throw new Error("no source was created");
    }
    return source;
  }

  /** Follows the conversation and shows these contents, numbered from 1; gives what stops following. */
  followWith(contents: EventContent[]): () => void {
    const close = this.conversation.follow();
    this.source.open();
    for (const [index, content] of contents.entries()) {
      this.source.send(index + 1, eventOf(index + 1, content));
    }
    this.drawFrame();
    return close;
  }

  /** The browser draws: the frames asked for are shown. */
  drawFrame(): void {
    const shows = [...this.frames.values()];
    this.frames.clear();
    for (const show of shows) {
      show();
    }
  }
}

/** The contents of a turn that runs. */
export const RUNNING_TURN: EventContent[] = [
  { kind: "user_message", turnId: FIRST_TURN, text: "Paint it" },
  { kind: "turn_started", turnId: FIRST_TURN },
];

/** A turn that runs, then a message that waits behind it. */
export const QUEUE: EventContent[] = [
  ...RUNNING_TURN,
  { kind: "user_message", turnId: SECOND_TURN, text: "Then dry it" },
];

/** Two messages that wait behind a turn that runs. */
export const LONG_QUEUE: EventContent[] = [
  ...QUEUE,
  { kind: "user_message", turnId: THIRD_TURN, text: "Then hang it" },
];

/** The event of this number by which the stop of the first turn cancels this message. */
export function stoppedMessage(number: number, turnId: string): ConversationEvent {
  return eventOf(number, { kind: "turn_cancelled", turnId, stopOf: FIRST_TURN });
}

/** A turn that runs and asks a question. */
export const ASKING_TURN: EventContent[] = [
  ...RUNNING_TURN,
  {
    kind: "question_asked",
    turnId: FIRST_TURN,
    questionId: QUESTION_ID,
    questions: [questionOf()],
  },
];

/** Identifier of another conversation than CONVERSATION_ID. */
export const OTHER_CONVERSATION_ID = "6f1c1a52-0f0b-4b8e-8a53-0f7f5a3c0001";

/** The card of a question: what it shows, the choices it sent, and the answers the test gives them. */
export class FakeCard {
  readonly form: ChoiceForm;
  view: ChoiceView;
  readonly sent: number[][][] = [];
  private settle: ((refusal: string | undefined) => void) | undefined;

  /** A card with nothing chosen among these questions. */
  constructor(questions: Question[]) {
    this.view = emptyChoice(questions);
    this.form = new ChoiceForm({
      questions,
      onChange: (view) => {
        this.view = view;
      },
      onAnswer: (choices) => {
        this.sent.push(choices);
        return new Promise((resolve) => {
          this.settle = resolve;
        });
      },
    });
  }

  /** The core takes the last choices sent, or refuses them for this reason, and the card shows it. */
  async answer(refusal: string | undefined): Promise<void> {
    this.settle?.(refusal);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

/** The page of a new conversation: the choice it shows, and the conversations it went to. */
export class FakeNewPage {
  readonly newConversation: NewConversation;
  readonly workspace = new FakeSharedLists();
  choice: AgentChoice = { agentName: undefined, pickedModel: undefined };
  readonly startedIds: string[] = [];

  /**
   * The page with this fetch, opened at an address that asks for this agent, or for none, and with
   * the choice kept with its draft, if any.
   */
  constructor(fetcher: Fetcher, requestedName?: string, savedChoice?: AgentChoice) {
    this.newConversation = new NewConversation({
      fetcher,
      workspace: this.workspace,
      requestedName,
      savedChoice,
      onChange: (choice) => {
        this.choice = choice;
      },
      onStarted: (id) => {
        this.startedIds.push(id);
        return Promise.resolve();
      },
    });
  }
}

/** The conversations of the agent of this name, as many as this. */
export function groupOf(name: string, count: number): AgentGroup {
  const conversations = Array.from({ length: count }, () => conversationOf({ agent: name }));
  return { name, agent: agentOf({ name }), conversations };
}

/** A page that is read again while it is visible, which the test decides. */
export class FakePolledPage {
  visibilityState: DocumentVisibilityState = "visible";
  readCount = 0;
  readonly poller = new VisiblePoller(this, () => {
    this.readCount += 1;
    return Promise.resolve();
  });
}

/** What the core answers about the folder of a conversation: one repository, with one changed file. */
export const CHANGES: Changes = {
  repositories: [
    {
      path: "shop",
      branch: "fix",
      base: "origin/main",
      comparedWith: "origin",
      files: [
        {
          path: "a.ts",
          kind: "modified",
          isUncommitted: true,
          lines: { added: 1, deleted: 1 },
        },
      ],
      omittedFiles: 0,
    },
  ],
  omittedRepositories: 0,
  looseFiles: [],
  omittedLooseFiles: 0,
  isSearchCut: false,
};

/** A file of these changes, and the diff that the core answers for it. */
export const CHANGED_FILE: ChangedFileName = { repository: "shop", path: "a.ts" };
export const FILE_DIFF: FileDiff = { text: "@@ -1 +1 @@\n-a\n+b\n", isCut: false };

/** Where the page reads them. */
export const CHANGES_PATH: string = ConversationPath.changes(CONVERSATION_ID);
export const DIFF_PATH: string = ConversationPath.fileDiff(CONVERSATION_ID, CHANGED_FILE);

/** Why the core refuses while the agent is offline. */
export const OFFLINE_REFUSAL: ApiError = {
  code: "agent_offline",
  message: "The agent is offline: its files can be read once it is back.",
};

/** A reader of the changes, and what the page shows of them now. */
export function changesReaderOf(fetcher: Fetcher): {
  reader: ChangesReader;
  page: { view: ChangesView };
} {
  const page = { view: UNREAD_CHANGES };
  const reader = new ChangesReader({
    conversationId: CONVERSATION_ID,
    fetcher,
    onChange: (view) => {
      page.view = view;
    },
  });
  return { reader, page };
}

/** A reader of the diff of one file, and what the page shows of it now. */
export function diffReaderOf(fetcher: Fetcher): {
  reader: DiffReader;
  page: { view: DiffView };
} {
  const page = { view: CLOSED_DIFF };
  const reader = new DiffReader({
    conversationId: CONVERSATION_ID,
    file: CHANGED_FILE,
    fetcher,
    onChange: (view) => {
      page.view = view;
    },
  });
  return { reader, page };
}

/** What the core answers when the deletion of a conversation would lose nothing that it found. */
export const NO_LOSS: Loss = {
  repositories: [],
  omittedRepositories: 0,
  looseFiles: 0,
  isSearchCut: false,
};

/** Where the page asks what would be lost, and where it deletes. */
export const LOSS_PATH: string = ConversationPath.loss(CONVERSATION_ID);
export const DELETION_PATH: string = ConversationPath.conversation(CONVERSATION_ID);

/** The deletion of a conversation, and what its dialog shows now. */
export function deletionOf(fetcher: Fetcher): {
  deletion: ConversationDeletion;
  page: { view: DeletionView };
} {
  const page = { view: UNCHECKED_DELETION };
  const deletion = new ConversationDeletion({
    conversationId: CONVERSATION_ID,
    fetcher,
    onChange: (view) => {
      page.view = view;
    },
  });
  return { deletion, page };
}

/** What a tab is told when another one changes the storage. */
export type StorageChange = Pick<StorageEvent, "key" | "newValue">;

/** The storage of a browser, which the test can fill or block. */
export class FakeStorage implements DraftStorage {
  readonly entries = new Map<string, string>();
  /** Whether it refuses every write, as in some private windows. */
  isRefusing = false;
  /** Whether every method throws, as when the browser blocks the storage. */
  isBlocked = false;
  /** How many entries it can hold. */
  maxEntries = Number.POSITIVE_INFINITY;
  /** The longest value it takes: a longer one is refused, as a text larger than the quota. */
  maxValueLength = Number.POSITIVE_INFINITY;
  /** What another tab is told of, in order: the values written, and null for a removal. */
  readonly changes: StorageChange[] = [];

  /** How many entries it holds. */
  get length(): number {
    this.throwWhenBlocked();
    return this.entries.size;
  }

  /** The key at this position; null after the last one. */
  key(index: number): string | null {
    this.throwWhenBlocked();
    return [...this.entries.keys()][index] ?? null;
  }

  /** The value under this key; null when there is none. */
  getItem(key: string): string | null {
    this.throwWhenBlocked();
    return this.entries.get(key) ?? null;
  }

  /** Keeps this value, or throws when it refuses or when a new entry is one too many. */
  setItem(key: string, value: string): void {
    this.throwWhenBlocked();
    const isFull = !this.entries.has(key) && this.entries.size >= this.maxEntries;
    if (this.isRefusing || isFull || value.length > this.maxValueLength) {
      throw new Error("quota exceeded");
    }
    this.entries.set(key, value);
    this.changes.push({ key, newValue: value });
  }

  /** Forgets the value under this key. */
  removeItem(key: string): void {
    this.throwWhenBlocked();
    const isRemoved = this.entries.delete(key);
    if (isRemoved) {
      this.changes.push({ key, newValue: null });
    }
  }

  /** Throws when the test blocked the storage. */
  private throwWhenBlocked(): void {
    if (this.isBlocked) {
      throw new Error("storage disabled");
    }
  }
}

/** The key of the draft of CONVERSATION_ID in the storage. */
export const DRAFT_KEY = `shepod.draft.${CONVERSATION_ID}`;

/** A saved draft as the storage holds it, with this text and this date. */
export function savedDraft(text: string, savedAt = 1): string {
  return JSON.stringify({ text, savedAt });
}

/** The keeper of the draft of CONVERSATION_ID in this storage and this page, and what it told the input. */
export function draftKeeperOf(
  storage: FakeStorage,
  signOut = new SignOutState(),
): {
  keeper: DraftKeeper;
  /** The texts of the other tabs that the input took. */
  followed: string[];
  /** Their files. */
  followedFiles: Attachment[][];
  refusals: boolean[];
} {
  const followed: string[] = [];
  const followedFiles: Attachment[][] = [];
  const refusals: boolean[] = [];
  const keeper = new DraftKeeper({
    id: CONVERSATION_ID,
    storage,
    signOut,
    onFollow: ({ text, attachments = [] }) => {
      followed.push(text);
      followedFiles.push(attachments);
    },
    onRefusal: (isRefused) => {
      refusals.push(isRefused);
    },
  });
  return { keeper, followed, followedFiles, refusals };
}
