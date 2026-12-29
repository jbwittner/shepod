import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";

import {
  type AgentEvent,
  type AgentSettings,
  type ApiError,
  type Attachment,
  AttachmentSchema,
  type Changes,
  type ChangesRequest,
  ChangesRequestSchema,
  type CommandDetails,
  type ConfigurationMessage,
  type Conversation,
  type ConversationEvent,
  ConversationEventSchema,
  type Hello,
  isFinalEvent,
  PROTOCOL_VERSION,
  type Question,
  type QuestionAnswer,
  type TurnAttachment,
  type TurnConfiguration,
} from "@jbwittner/shepod-common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { DataSource } from "typeorm";
import { onTestFinished, vi } from "vitest";
import WebSocket from "ws";
import { z } from "zod";

import { AgentChanges } from "../src/agents/agent-changes.ts";
import { AgentDeletions } from "../src/agents/agent-deletions.ts";
import { AgentQuotas } from "../src/agents/agent-quotas.ts";
import { type AgentServer, createAgentServer } from "../src/agents/agent-socket.ts";
import { AgentTurns } from "../src/agents/agent-turns.ts";
import { QuotaStore, type StoredQuota } from "../src/agents/quota-store.ts";
import { type AgentConnection, AgentRegistry } from "../src/agents/registry.ts";
import type { FileHeaders } from "../src/attachments/attachment-headers.ts";
import {
  AttachmentStore,
  filesOfMessage,
  type StoredFile,
} from "../src/attachments/attachment-store.ts";
import { AttachmentsService } from "../src/attachments/attachments.service.ts";
import { type CoreConfig, readConfig } from "../src/config/config.ts";
import {
  ConfigurationService,
  type ConfigurationSource,
  type ResolvedConfiguration,
} from "../src/configuration/configuration.service.ts";
import {
  ConfigurationStore,
  type StoredConfiguration,
} from "../src/configuration/configuration-store.ts";
import { RepositoryError } from "../src/configuration/git-repository.ts";
import type { RepositoryConfiguration } from "../src/configuration/repository-configuration.ts";
import type { RepositoryTree, TreeFile } from "../src/configuration/repository-tree.ts";
import {
  ALREADY_STORED,
  type AppendResult,
  ConversationStore,
  type CreatedConversation,
  type NewConversation,
  type PendingDeletion,
  type QueuedTurn,
  type StartedTurn,
  StoreUnavailableError,
  type UnfinishedConversation,
  type UnfinishedTurn,
} from "../src/conversations/conversation-store.ts";
import type { ConfiguredTurn } from "../src/conversations/conversations.service.ts";
import {
  ConversationsService,
  type TurnGateway,
  type TurnListener,
} from "../src/conversations/conversations.service.ts";
import {
  detailsOf,
  eventContentOf,
  shownContentOf,
  type StoredContent,
  turnStartedContent,
  type UserMessage,
} from "../src/conversations/event-content.ts";
import { EventStream } from "../src/conversations/event-stream.ts";
import { CoreModule, type CoreModuleOptions, prepareApp } from "../src/core.module.ts";
import {
  packConfiguration,
  type PackedConfiguration,
} from "../src/database/configuration-content.ts";
import { databaseOptions } from "../src/database/database-options.ts";
import { TypeormConversationStore } from "../src/database/typeorm-conversation-store.ts";

/** The token of each agent, as the core reads them from SHEPOD_CORE_TOKENS. */
export function agentTokens(tokens: Record<string, string>): Map<string, string> {
  return new Map(Object.entries(tokens));
}

/** A file of core tokens with this content, in a folder of its own; deleted when the test ends. */
export function tokensFile(content: string): string {
  const folder = mkdtempSync(join(tmpdir(), "shepod-tokens-"));
  onTestFinished(() => {
    rmSync(folder, { recursive: true });
  });
  const file = join(folder, "tokens");
  writeFileSync(file, content);
  return file;
}

/**
 * Where the test servers listen, as the tests connect there: on every address, macOS may give a port
 * that another program holds on this one, and that program answers. The reverse was never seen.
 */
const LOOPBACK = "127.0.0.1";

/** URL of a core whose database health is faked: never connected to. */
const UNUSED_DATABASE_URL = "postgres://unused:unused@127.0.0.1:1/unused";

/** The Postgres image of the Compose file, so that tests meet the same version. */
const POSTGRES_IMAGE = "postgres:18-alpine";

/** Port of Postgres inside its container. */
const POSTGRES_PORT = 5432;

/** Interval between two polls of waitForStatus. */
const POLL_INTERVAL_MS = 100;

/** Starts a real Postgres with Docker, on this host port when given; the caller stops it. */
export async function startPostgres(hostPort?: number): Promise<StartedPostgreSqlContainer> {
  let container = new PostgreSqlContainer(POSTGRES_IMAGE);
  if (hostPort !== undefined) {
    container = container.withExposedPorts({ container: POSTGRES_PORT, host: hostPort });
  }
  return container.start();
}

/** An open store on a Postgres of its own; stop() closes both. */
export type RunningStore = {
  store: TypeormConversationStore;
  dataSource: DataSource;
  url: string;
  stop(): Promise<void>;
};

/** Starts a real Postgres and opens a store on it, with the options and the migrations of the core. */
export async function startStore(): Promise<RunningStore> {
  const postgres = await startPostgres();
  const url = postgres.getConnectionUri();
  const dataSource = new DataSource(databaseOptions(url));
  await dataSource.initialize();
  const store = new TypeormConversationStore(dataSource);
  await store.open();
  const stop = async (): Promise<void> => {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
    await postgres.stop();
  };
  return { store, dataSource, url, stop };
}

/** The network between a core and its Postgres, which the test can silence or cut. */
export type DatabaseProxy = {
  /** The database's URL through the proxy. */
  url: string;
  /** Loses every byte from now on, both ways, without closing a connection. */
  silence(): void;
  /** Carries the bytes again; those lost stay lost. */
  restore(): void;
  /** Cuts the core's side of the next connection that sends COMMIT, which is kept for deliverCommit. */
  holdNextCommit(): void;
  /** Gives Postgres the COMMIT that was kept. */
  deliverCommit(): void;
  close(): void;
};

/** Starts a proxy on a free port, in front of the Postgres of this URL. */
export async function startDatabaseProxy(databaseUrl: string): Promise<DatabaseProxy> {
  const target = new URL(databaseUrl);
  const sockets: Socket[] = [];
  let isSilent = false;
  let isHoldingCommit = false;
  let deliver = (): void => {};
  const server = createServer((client) => {
    const postgres = connect(Number(target.port), target.hostname);
    let isCommitHeld = false;
    sockets.push(client, postgres);
    client.on("data", (data) => {
      if (isHoldingCommit && data.includes("COMMIT")) {
        isHoldingCommit = false;
        isCommitHeld = true;
        deliver = (): void => {
          postgres.write(data);
        };
        client.destroy();
      } else if (!isSilent) {
        postgres.write(data);
      }
    });
    postgres.on("data", (data) => {
      if (!isSilent) {
        client.write(data);
      }
    });
    client.on("close", () => {
      if (!isCommitHeld) {
        postgres.destroy();
      }
    });
    postgres.on("close", () => client.destroy());
    client.on("error", () => {});
    postgres.on("error", () => {});
  });
  await new Promise<void>((resolve) => {
    server.listen(0, LOOPBACK, resolve);
  });
  const url = new URL(databaseUrl);
  url.hostname = "127.0.0.1";
  url.port = String((server.address() as AddressInfo).port);
  return {
    url: url.toString(),
    silence: (): void => {
      isSilent = true;
    },
    restore: (): void => {
      isSilent = false;
    },
    holdNextCommit: (): void => {
      isHoldingCommit = true;
    },
    deliverCommit: (): void => {
      deliver();
    },
    close: (): void => {
      for (const socket of sockets) {
        socket.destroy();
      }
      server.close();
    },
  };
}

/** Opens another store on this URL, as a second core would; the caller destroys its data source. */
export async function openStore(
  url: string,
): Promise<{ store: TypeormConversationStore; dataSource: DataSource }> {
  const dataSource = new DataSource(databaseOptions(url));
  await dataSource.initialize();
  const store = new TypeormConversationStore(dataSource);
  await store.open();
  return { store, dataSource };
}

/** A data source that never connected, as before Postgres first answers. */
export function unconnectedDataSource(): DataSource {
  return new DataSource(databaseOptions(UNUSED_DATABASE_URL));
}

/** A store on such a data source. */
export function unconnectedStore(): TypeormConversationStore {
  return new TypeormConversationStore(unconnectedDataSource());
}

/** A new conversation with random identifiers, with the given fields replaced. */
export function newConversation(overrides: Partial<NewConversation> = {}): NewConversation {
  return {
    id: randomUUID(),
    agent: "demo",
    title: "Hello",
    turnId: randomUUID(),
    text: "Hello",
    ...overrides,
  };
}

/** A file as the core keeps it, with a random identifier, with the given fields replaced. */
export function turnAttachment(overrides: Partial<TurnAttachment> = {}): TurnAttachment {
  return {
    id: randomUUID(),
    name: "server.log",
    mediaType: "application/octet-stream",
    size: 7,
    digest: "a".repeat(64),
    ...overrides,
  };
}

/** The same file as the front end sees it. */
export function withoutDigest(attachment: TurnAttachment): Attachment {
  const shown: Partial<TurnAttachment> = { ...attachment };
  delete shown.digest;
  return AttachmentSchema.parse(shown);
}

/** Polls this URL until it answers with this status; throws after the delay, with the last status. */
export async function waitForStatus(url: string, status: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = 0;
  while (lastStatus !== status && Date.now() < deadline) {
    lastStatus = (await fetch(url)).status;
    if (lastStatus !== status) {
      await new Promise((resolve) => {
        setTimeout(resolve, POLL_INTERVAL_MS);
      });
    }
  }
  if (lastStatus !== status) {
    throw new Error(`${url} still answers ${lastStatus}, not ${status}`);
  }
}

/** The front token of the cores startCore starts: what the sign-in form receives. */
export const TEST_FRONT_TOKEN = "test-front-token-0123456789";

/** Signs in to this core with TEST_FRONT_TOKEN; resolves with the headers of a signed-in browser request. */
export async function signIn(core: RunningCore): Promise<Record<string, string>> {
  const response = await fetch(`${core.url}/api/session`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: core.url },
    body: JSON.stringify({ token: TEST_FRONT_TOKEN }),
  });
  const setCookie = response.headers.get("set-cookie") ?? "";
  if (response.status !== 200 || setCookie === "") {
    throw new Error(`sign-in answered ${response.status}`);
  }
  // A browser sends back only the name=value pair, with the page's origin on writes.
  return { cookie: setCookie.split(";")[0] ?? "", origin: core.url };
}

/** The core's default configuration with the agents' port on 0, since test files run in parallel. */
export function testConfig(overrides: Partial<CoreConfig> = {}): CoreConfig {
  return { ...readConfig({}), agentPort: 0, ...overrides };
}

/** A core listening on a free local port; close() stops it as a SIGTERM would. */
export type RunningCore = { url: string; app: NestExpressApplication; close(): Promise<void> };

/** The options of a core with no agent and a ready database, with these fields of its configuration replaced. */
export function coreOptions(config: Partial<CoreConfig> = {}): CoreModuleOptions {
  const conversationStore = new InMemoryConversationStore();
  return {
    config: testConfig(config),
    registry: new AgentRegistry(agentTokens({})),
    databaseHealth: { isReady: (): Promise<boolean> => Promise.resolve(true) },
    conversationStore,
    attachmentStore: conversationStore.attachments,
    configurationStore: new InMemoryConfigurationStore(),
    quotaStore: new InMemoryQuotaStore(),
    databaseUrl: UNUSED_DATABASE_URL,
    frontToken: TEST_FRONT_TOKEN,
  };
}

/** Starts the core's HTTP application with no agent and a ready database, with the given options replaced. */
export async function startCore(overrides: Partial<CoreModuleOptions> = {}): Promise<RunningCore> {
  const options: CoreModuleOptions = { ...coreOptions(), ...overrides };
  const app = await NestFactory.create<NestExpressApplication>(CoreModule.register(options), {
    logger: false,
    abortOnError: false,
  });
  prepareApp(app);
  await app.listen(0);
  const url = await app.getUrl();
  return { url, app, close: (): Promise<void> => app.close() };
}

/** Creates a temporary built front end holding only an index.html with this content. */
export function frontEndDir(indexHtml: string): string {
  const dir = mkdtempSync(join(tmpdir(), "shepod-front-"));
  writeFileSync(join(dir, "index.html"), indexHtml);
  return dir;
}

/** The default model of the test agents: neither the one of SETTINGS nor in the list they offer. */
export const DEFAULT_MODEL = "claude-opus-4-8";

/** A connection of the given instance whose send() and close() are spies, with the given fields replaced. */
export function fakeConnection(
  instanceId: string,
  overrides: Partial<AgentConnection> = {},
): AgentConnection {
  return {
    instanceId,
    agentVersion: "0.0.0",
    protocolVersion: PROTOCOL_VERSION,
    missing: [],
    provider: "claude-code",
    model: DEFAULT_MODEL,
    models: [],
    send: vi.fn(),
    configure: vi.fn(),
    close: vi.fn(),
    ...overrides,
  };
}

/** A turn_start as the core sends it, for a new conversation and a new turn. */
export function turnStartOf(overrides: Partial<ConfiguredTurn> = {}): ConfiguredTurn {
  return {
    type: "turn_start",
    conversationId: randomUUID(),
    turnId: randomUUID(),
    text: "Hello",
    hasHistory: false,
    ...overrides,
  };
}

/** One question with two choices, of which one may be taken, with the given fields replaced. */
export function questionOf(overrides: Partial<Question> = {}): Question {
  return {
    question: "Which color?",
    header: "Color",
    isMultiple: false,
    options: [
      { label: "Red", description: "Warm" },
      { label: "Blue", description: "Cold" },
    ],
    ...overrides,
  };
}

/** A listener of a turn whose two methods are spies. */
export function spyListener(): TurnListener {
  return { onEvent: vi.fn(), onLost: vi.fn(), onNotReceived: vi.fn(), onDetached: vi.fn() };
}

/** The turns of the agent "demo", which is online through a fake connection, all visible to the test. */
export type TurnsUnderTest = {
  registry: AgentRegistry;
  turns: AgentTurns;
  connection: AgentConnection;
};

/** A service without a repository: every agent has the default settings. */
export function defaultConfiguration(): ConfigurationService {
  return new ConfigurationService(undefined, new InMemoryConfigurationStore());
}

/** Builds the turns of an online agent whose connection has these fields replaced. */
export function turnsUnderTest(
  overrides: Partial<AgentConnection> = {},
  configuration = defaultConfiguration(),
): TurnsUnderTest {
  const registry = new AgentRegistry(agentTokens({ demo: "token-demo" }));
  const connection = fakeConnection("i1", overrides);
  registry.accept("demo", connection);
  const turns = new AgentTurns(registry, configuration);
  turns.open();
  return { registry, turns, connection };
}

/** A running agents' server for the agent "demo" (token "token-demo"), on a free local port. */
export type RunningAgentServer = {
  url: string;
  registry: AgentRegistry;
  turns: AgentTurns;
  agents: AgentServer;
  attachments: InMemoryAttachmentStore;
  quotaStore: InMemoryQuotaStore;
  conversationStore: InMemoryConversationStore;
};

/** Starts the agents' server on a free port, its turns known unless asked; the caller closes it with agents.close(). */
export async function startAgentServer(
  configuration = defaultConfiguration(),
  registry = new AgentRegistry(agentTokens({ demo: "token-demo" })),
  areTurnsOpen = true,
): Promise<RunningAgentServer> {
  const turns = new AgentTurns(registry, configuration);
  if (areTurnsOpen) {
    turns.open();
  }
  const quotaStore = new InMemoryQuotaStore();
  const quotas = new AgentQuotas(registry, quotaStore);
  const { service, store: attachments } = attachmentsUnderTest();
  onTestFinished(() => {
    service.onModuleDestroy();
  });
  const conversationStore = new InMemoryConversationStore();
  const deletions = new AgentDeletions(registry, conversationStore);
  const changes = new AgentChanges(registry);
  const agents = createAgentServer(registry, turns, changes, quotas, service, deletions);
  await new Promise<void>((resolve) => {
    agents.server.listen(0, LOOPBACK, resolve);
  });
  const { port } = agents.server.address() as AddressInfo;
  const url = `ws://127.0.0.1:${port}`;
  return { url, registry, turns, agents, attachments, quotaStore, conversationStore };
}

/** A valid hello of the agent "demo", with the given fields replaced. */
export function helloOf(overrides: Partial<Hello> = {}): Hello {
  return {
    type: "hello",
    agent: "demo",
    protocolVersion: PROTOCOL_VERSION,
    agentVersion: "0.0.0",
    instanceId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
    ...overrides,
  };
}

/** What the core answered to a connection: its first message, its close code or its HTTP status. */
export type ExchangeResult = { welcome?: unknown; code?: number; status?: number };

/** Opens a connection with this token, sends the hello, and resolves with the core's answer. */
export function exchange(url: string, token: string, message: Hello): Promise<ExchangeResult> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } });
    ws.on("open", () => {
      ws.send(JSON.stringify(message));
    });
    ws.on("message", (data) => {
      // ws gives a Buffer: its binaryType stays "nodebuffer", never ArrayBuffer nor fragments.
      // eslint-disable-next-line @typescript-eslint/no-base-to-string
      resolve({ welcome: JSON.parse(data.toString()) });
    });
    ws.on("close", (code) => {
      resolve({ code });
    });
    ws.on("unexpected-response", (_request, response) => {
      resolve({ status: response.statusCode });
    });
  });
}

/** Opens a connection with this token and resolves with the socket once the core welcomed it. */
export function connectAgent(
  url: string,
  token: string,
  message: Hello,
  isAnsweringPings: boolean,
): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: { authorization: `Bearer ${token}` },
      autoPong: isAnsweringPings,
    });
    ws.on("open", () => {
      ws.send(JSON.stringify(message));
    });
    ws.once("message", () => {
      resolve(ws);
    });
    ws.on("error", reject);
    ws.on("close", (code) => {
      reject(new Error(`connection closed with ${code} before the welcome`));
    });
  });
}

/** Resolves with the next message this socket receives, parsed; ask for it before it can arrive. */
export function nextMessage(ws: WebSocket): Promise<unknown> {
  return new Promise((resolve) => {
    ws.once("message", (data) => {
      // ws gives a Buffer: its binaryType stays "nodebuffer", never ArrayBuffer nor fragments.
      // eslint-disable-next-line @typescript-eslint/no-base-to-string
      resolve(JSON.parse(data.toString()));
    });
  });
}

/** Resolves with "ping" when the core pings this socket, or with the close code if it closes first. */
export function nextPingOrClose(ws: WebSocket): Promise<"ping" | number> {
  return new Promise((resolve) => {
    ws.once("ping", () => {
      resolve("ping");
    });
    ws.once("close", (code) => {
      resolve(code);
    });
  });
}

/** Resolves once the core answered a ping of this socket, so it has read every frame sent before. */
export function roundTrip(ws: WebSocket): Promise<void> {
  return new Promise((resolve) => {
    ws.once("pong", () => {
      resolve();
    });
    ws.ping();
  });
}

/** A free local port that nothing listens on: connecting to it is refused. */
export async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, LOOPBACK, resolve);
  });
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  return port;
}

/** Whether a TCP connection to this address opens. */
export function isPortOpen(address: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, address);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => {
      resolve(false);
    });
  });
}

/** A local TCP server that accepts connections and never answers, like a hung database. */
export type SilentServer = { port: number; close(): void };

/** Starts a silent server on a free port; close() also drops the connections it accepted. */
export async function startSilentServer(): Promise<SilentServer> {
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, LOOPBACK, resolve);
  });
  const { port } = server.address() as AddressInfo;
  const close = (): void => {
    for (const socket of sockets) {
      socket.destroy();
    }
    server.close();
  };
  return { port, close };
}

/** What an agent reports when a tool starts, and when it ends. */
type CommandStarted = Extract<AgentEvent, { kind: "tool_started" }>;
type CommandFinished = Extract<AgentEvent, { kind: "tool_finished" }>;

/** A turn as InMemoryConversationStore keeps it. */
type MemoryTurn = {
  id: string;
  content: UserMessage;
  model: string | undefined;
  state: "queued" | "running" | "completed" | "ended";
  lastSequence: number;
  isStopRequested: boolean;
  instanceId?: string | undefined;
  startedAt?: Date;
};

/** A conversation as InMemoryConversationStore keeps it. */
type MemoryConversation = {
  conversation: Conversation;
  turns: MemoryTurn[];
  events: ConversationEvent[];
  /** What was stored for each event, with the details of the commands. */
  contents: StoredContent[];
};

/** The attached files in memory, with the same rules as in Postgres, and failures on demand. */
export class InMemoryAttachmentStore extends AttachmentStore {
  readonly #files = new Map<string, StoredFile & { conversationId: string | null; at: Date }>();
  /** The agent of each conversation that has files. */
  readonly #agents = new Map<string, string>();
  /** Makes every call fail. */
  isFailing = false;
  /** Runs before each read of a content, for what happens meanwhile. */
  onRead: () => Promise<void> = () => Promise.resolve();

  /** Keeps a file, without a conversation. */
  override create(attachment: TurnAttachment, content: Buffer): Promise<void> {
    return this.#run(() => {
      this.#files.set(attachment.id, { attachment, content, conversationId: null, at: new Date() });
    });
  }

  /** Describes a file. */
  override find(id: string): Promise<TurnAttachment | undefined> {
    return this.#run(() => this.#files.get(id)?.attachment);
  }

  /** A file with its content. */
  override async read(id: string): Promise<StoredFile | undefined> {
    await this.onRead();
    return this.#run(() => this.#files.get(id));
  }

  /** The same, for the agent of its conversation only. */
  override async readForAgent(id: string, agent: string): Promise<StoredFile | undefined> {
    await this.onRead();
    return this.#run(() => {
      const file = this.#files.get(id);
      const owner = this.#agents.get(file?.conversationId ?? "");
      return owner === agent ? file : undefined;
    });
  }

  /** Deletes a file that no message has. */
  override deleteUnsent(id: string): Promise<boolean> {
    return this.#run(() => {
      const isUnsent = this.#files.get(id)?.conversationId === null;
      return isUnsent && this.#files.delete(id);
    });
  }

  /** Deletes the older files that no message has. */
  override deleteUnsentBefore(date: Date): Promise<number> {
    return this.#run(() => {
      const old = [...this.#files].filter(
        ([, file]) => file.conversationId === null && file.at < date,
      );
      for (const [id] of old) {
        this.#files.delete(id);
      }
      return old.length;
    });
  }

  /** Gives these files to a conversation of this agent, as the message that names them does. */
  attach(ids: string[], conversationId: string, agent: string): TurnAttachment[] {
    const files = filesOfMessage(ids, [...this.#files.values()], conversationId);
    for (const id of ids) {
      const file = this.#files.get(id);
      if (file !== undefined) {
        file.conversationId = conversationId;
      }
    }
    this.#agents.set(conversationId, agent);
    return files;
  }

  /** The names of the files kept, read at once. */
  storedNames(): string[] {
    return [...this.#files.values()].map((file) => file.attachment.name);
  }

  /** Runs this work unless the store fails. */
  async #run<Result>(work: () => Result): Promise<Result> {
    await Promise.resolve();
    if (this.isFailing) {
      throw new StoreUnavailableError("ECONNREFUSED", false);
    }
    return work();
  }
}

/** An answer that a test reads: it takes the content at once, or when the test says so. */
export class FakeFileResponse extends Writable {
  status: number | undefined;
  sentHeaders: FileHeaders | undefined;
  readonly #chunks: Buffer[] = [];
  #isSlow: boolean;
  #take: () => void = () => {};

  /** An answer whose peer takes everything at once, unless it is slow. */
  constructor({ isSlow = false } = {}) {
    super();
    this.#isSlow = isSlow;
  }

  /** Records the start of the answer. */
  writeHead(status: number, headers: FileHeaders): void {
    this.status = status;
    this.sentHeaders = headers;
  }

  /** Takes a chunk now or later. */
  override _write(chunk: Buffer, _encoding: string, done: () => void): void {
    this.#chunks.push(chunk);
    if (this.#isSlow) {
      this.#take = done;
    } else {
      done();
    }
  }

  /** Has the slow peer take what it was sent, and what follows. */
  takeAll(): void {
    this.#isSlow = false;
    this.#take();
    this.#take = (): void => {};
  }

  /** The content sent so far. */
  sentText(): string {
    return Buffer.concat(this.#chunks).toString();
  }
}

/** The service of the attached files on in-memory stores, all visible to the test. */
export type AttachmentsUnderTest = {
  service: AttachmentsService;
  store: InMemoryAttachmentStore;
  conversations: InMemoryConversationStore;
};

/** Builds the service; the store of the conversations is open unless asked. */
export function attachmentsUnderTest({ isOpen = true } = {}): AttachmentsUnderTest {
  const conversations = new InMemoryConversationStore();
  conversations.isOpen = isOpen;
  const store = conversations.attachments;
  const service = new AttachmentsService(store, conversations);
  return { service, store, conversations };
}

/** The conversations in memory, with the same rules as in Postgres, and failures on demand. */
export class InMemoryConversationStore extends ConversationStore {
  readonly #conversations = new Map<string, MemoryConversation>();
  /** Where the files of the messages are. */
  readonly attachments = new InMemoryAttachmentStore();
  #pendingDeletions: PendingDeletion[] = [];
  /** Makes every call fail: before it does anything, or for a write after it was committed. */
  failure: "none" | "before" | "after_commit" = "none";
  /** False for a store that opens later, with open(): the others are open from the start. */
  isOpen = true;
  readonly #listeners: ((unfinished: UnfinishedConversation[]) => void)[] = [];

  /** Calls this listener at once when the store is open, and at each open(). */
  override onOpen(listener: (unfinished: UnfinishedConversation[]) => void): void {
    this.#listeners.push(listener);
    if (this.isOpen) {
      listener(this.#unfinished());
    }
  }

  /** Does nothing: this store never closes. */
  override onClosing(): void {}

  /** Opens the store, as after a restart of the core: the listeners get what is unfinished. */
  open(): void {
    this.isOpen = true;
    for (const listener of this.#listeners) {
      listener(this.#unfinished());
    }
  }

  /** The conversations with a turn that runs or a message that waits. */
  #unfinished(): UnfinishedConversation[] {
    const unfinished: UnfinishedConversation[] = [];
    for (const [id, { conversation, turns, events }] of this.#conversations) {
      const running = turns.find((turn) => turn.state === "running");
      const isWaiting = turns.some((turn) => turn.state === "queued");
      const entry: UnfinishedConversation = {
        id,
        agent: conversation.agent,
        lastNumber: events.length,
      };
      if (running !== undefined) {
        const { lastSequence, isStopRequested, instanceId, startedAt } = running;
        entry.running = { turnId: running.id, lastSequence, isStopRequested };
        if (instanceId !== undefined) {
          entry.running.instanceId = instanceId;
        }
        if (startedAt !== undefined) {
          entry.running.startedAt = startedAt;
        }
        const last = events.findLast((event) => event.kind.startsWith("question_"));
        if (last?.kind === "question_asked" && last.turnId === running.id) {
          entry.running.question = { questionId: last.questionId, questions: last.questions };
        }
      }
      if (running !== undefined || isWaiting) {
        unfinished.push(entry);
      }
    }
    return unfinished;
  }

  /** Creates a conversation with its first message, as a turn that waits. */
  override create(input: NewConversation): Promise<CreatedConversation> {
    return this.#write(() => {
      const now = new Date().toISOString();
      const { id, agent, title, turnId, text, model } = input;
      const content = this.#messageOf(text, input.attachments, id, agent);
      const stored: MemoryConversation = {
        conversation: { id, agent, title, state: "idle", createdAt: now, updatedAt: now },
        turns: [queuedInMemory(turnId, content, model)],
        events: [],
        contents: [],
      };
      this.#conversations.set(id, stored);
      const event = storeInMemory(stored, turnId, content);
      return { conversation: viewOf(stored), event };
    });
  }

  /** The most recently active conversations first. */
  override list(): Promise<Conversation[]> {
    return this.#read(() => {
      const conversations = [...this.#conversations.values()].map(viewOf);
      return conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });
  }

  /** The conversation with this id; undefined when there is none. */
  override find(id: string): Promise<Conversation | undefined> {
    return this.#read(() => {
      let found: Conversation | undefined;
      const stored = this.#conversations.get(id);
      if (stored !== undefined) {
        found = viewOf(stored);
      }
      return found;
    });
  }

  /** Adds a message to an existing conversation, as a turn that waits. */
  override addTurn(
    id: string,
    turnId: string,
    text: string,
    model?: string,
    attachments?: string[],
  ): Promise<ConversationEvent | undefined> {
    return this.#write(() => {
      let event: ConversationEvent | undefined;
      const stored = this.#conversations.get(id);
      if (stored !== undefined) {
        const content = this.#messageOf(text, attachments, id, stored.conversation.agent);
        stored.turns.push(queuedInMemory(turnId, content, model));
        event = storeInMemory(stored, turnId, content);
      }
      return event;
    });
  }

  /** Deletes a conversation, whose agent has to do the same; undefined when there is none. */
  override delete(id: string): Promise<string | undefined> {
    return this.#write(() => {
      const agent = this.#conversations.get(id)?.conversation.agent;
      if (agent !== undefined) {
        this.#conversations.delete(id);
        this.#pendingDeletions.push({ conversationId: id, agent });
      }
      return agent;
    });
  }

  /** The deletions that no agent has confirmed, the oldest first. */
  override pendingDeletions(): Promise<PendingDeletion[]> {
    return this.#read(() => [...this.#pendingDeletions]);
  }

  /** Forgets a deletion that its agent confirmed. */
  override forgetDeletion(conversationId: string, agent: string): Promise<void> {
    return this.#write(() => {
      this.#pendingDeletions = this.#pendingDeletions.filter(
        (deletion) => deletion.conversationId !== conversationId || deletion.agent !== agent,
      );
    });
  }

  /** The stored form of a message, whose files become those of its conversation. */
  #messageOf(text: string, ids: string[] | undefined, id: string, agent: string): UserMessage {
    const content: UserMessage = { kind: "user_message", text };
    if (ids !== undefined) {
      content.attachments = this.attachments.attach(ids, id, agent);
    }
    return content;
  }

  /** Marks the oldest queued turn running; undefined when one runs already or none waits. */
  override startNextTurn(
    id: string,
    commit?: string,
    instanceId?: string,
  ): Promise<StartedTurn | undefined> {
    return this.#write(() => {
      let started: StartedTurn | undefined;
      const stored = this.#conversations.get(id);
      const isRunning = stored?.turns.some((turn) => turn.state === "running") ?? false;
      const next = stored?.turns.find((turn) => turn.state === "queued");
      if (stored !== undefined && next !== undefined && !isRunning) {
        next.state = "running";
        next.instanceId = instanceId;
        next.startedAt = new Date();
        const hasHistory = stored.turns.some((turn) => turn.state === "completed");
        const event = storeInMemory(stored, next.id, turnStartedContent(commit));
        started = { turnId: next.id, text: next.content.text, hasHistory, event };
        if (next.content.attachments !== undefined) {
          started.attachments = next.content.attachments;
        }
        if (next.model !== undefined) {
          started.model = next.model;
        }
      }
      return started;
    });
  }

  /** The message that would start next; undefined when a turn runs or none waits. */
  override nextQueuedTurn(id: string): Promise<QueuedTurn | undefined> {
    return this.#read(() => {
      let queued: QueuedTurn | undefined;
      const turns = this.#conversations.get(id)?.turns ?? [];
      const next = turns.find((turn) => turn.state === "queued" || turn.state === "running");
      if (next?.state === "queued") {
        queued = { turnId: next.id };
        if (next.model !== undefined) {
          queued.model = next.model;
        }
      }
      return queued;
    });
  }

  /** Stores an event of a running turn, once for each number; a final one also ends it. */
  override append(
    id: string,
    turnId: string,
    event: AgentEvent,
    sequence?: number,
  ): Promise<AppendResult> {
    return this.#write(() => {
      let appended: AppendResult;
      const stored = this.#conversations.get(id);
      const turn = stored?.turns.find((each) => each.id === turnId && each.state === "running");
      if (stored !== undefined && turn !== undefined) {
        if (sequence !== undefined && sequence <= turn.lastSequence) {
          appended = ALREADY_STORED;
        } else {
          turn.lastSequence = sequence ?? turn.lastSequence;
          if (event.kind === "completed") {
            turn.state = "completed";
          } else if (isFinalEvent(event)) {
            turn.state = "ended";
          }
          appended = storeInMemory(stored, turnId, eventContentOf(event));
        }
      }
      return appended;
    });
  }

  /** Puts back in the queue a running turn without any event. */
  override requeue(id: string, turnId: string): Promise<void> {
    return this.#write(() => {
      const turns = this.#conversations.get(id)?.turns ?? [];
      const turn = turns.find((each) => each.id === turnId && each.state === "running");
      if (turn?.lastSequence === 0) {
        turn.state = "queued";
      }
    });
  }

  /** Keeps that a running turn must stop. */
  override requestStop(id: string, turnId: string): Promise<void> {
    return this.#write(() => {
      const turns = this.#conversations.get(id)?.turns ?? [];
      const turn = turns.find((each) => each.id === turnId && each.state === "running");
      if (turn !== undefined) {
        turn.isStopRequested = true;
      }
    });
  }

  /** Cancels a message that waits; undefined, and nothing stored, when this turn does not wait. */
  override cancelQueued(id: string, turnId: string): Promise<ConversationEvent | undefined> {
    return this.#write(() => {
      let event: ConversationEvent | undefined;
      const stored = this.#conversations.get(id);
      const turn = stored?.turns.find((each) => each.id === turnId && each.state === "queued");
      if (stored !== undefined && turn !== undefined) {
        turn.state = "ended";
        event = storeInMemory(stored, turnId, { kind: "turn_cancelled" });
      }
      return event;
    });
  }

  /** Cancels every message that waits, for the stop of this turn; the newest message first. */
  override cancelWaiting(id: string, stopOf: string): Promise<ConversationEvent[]> {
    return this.#write(() => {
      const events: ConversationEvent[] = [];
      const stored = this.#conversations.get(id);
      for (const turn of stored?.turns.toReversed() ?? []) {
        if (stored !== undefined && turn.state === "queued") {
          turn.state = "ended";
          events.push(storeInMemory(stored, turn.id, { kind: "turn_cancelled", stopOf }));
        }
      }
      return events;
    });
  }

  /** Fails the queued and running turns of this conversation. */
  override failUnfinished(message: string, id: string): Promise<ConversationEvent[]> {
    return this.#write(() => {
      const events: ConversationEvent[] = [];
      const stored = this.#conversations.get(id);
      for (const turn of stored?.turns ?? []) {
        const isUnfinished = turn.state === "queued" || turn.state === "running";
        if (stored !== undefined && isUnfinished) {
          turn.state = "ended";
          events.push(storeInMemory(stored, turn.id, { kind: "turn_failed", message }));
        }
      }
      return events;
    });
  }

  /** The events that follow this number, in order, at most this many. */
  override eventsAfter(id: string, number: number, limit: number): Promise<ConversationEvent[]> {
    return this.#read(() => this.storedEvents(id).slice(number, number + limit));
  }

  /** What was kept of the command that starts with this event; undefined when it starts no tool. */
  override commandDetails(id: string, number: number): Promise<CommandDetails | undefined> {
    return this.#read(() => {
      let details: CommandDetails | undefined;
      const stored = this.#conversations.get(id);
      const start = stored?.contents[number - 1];
      if (stored !== undefined && start?.kind === "tool_started") {
        const turnId = stored.events[number - 1]?.turnId;
        const end = stored.contents.find(
          (content, index) =>
            index >= number &&
            content.kind === "tool_finished" &&
            content.toolUseId === start.toolUseId &&
            stored.events[index]?.turnId === turnId,
        );
        details = detailsOf(start, end);
      }
      return details;
    });
  }

  /** The number of the conversation's last event; 0 when it has none. */
  override lastEventNumber(id: string): Promise<number> {
    return this.#read(() => this.storedEvents(id).length);
  }

  /** What is stored for this conversation, read at once even while the store fails. */
  storedEvents(id: string): ConversationEvent[] {
    return [...(this.#conversations.get(id)?.events ?? [])];
  }

  /** The ids of the stored conversations, read at once even while the store fails. */
  storedIds(): string[] {
    return [...this.#conversations.keys()];
  }

  /** Runs a read, which fails in the same cases as a write. */
  async #read<Result>(work: () => Result): Promise<Result> {
    await Promise.resolve();
    if (this.failure !== "none") {
      throw new StoreUnavailableError("ECONNREFUSED", false);
    }
    return work();
  }

  /** Runs a write, and fails before or after it when asked to. */
  async #write<Result>(work: () => Result): Promise<Result> {
    await Promise.resolve();
    if (this.failure === "before") {
      throw new StoreUnavailableError("ECONNREFUSED", false);
    }
    const result = work();
    if (this.failure === "after_commit") {
      throw new StoreUnavailableError("ECONNRESET", true);
    }
    return result;
  }
}

/** A message that waits, in memory. */
function queuedInMemory(id: string, content: UserMessage, model: string | undefined): MemoryTurn {
  return { id, content, model, state: "queued", lastSequence: 0, isStopRequested: false };
}

/** The start of a command, as its agent reports it. */
export function commandStart(toolUseId: string, command: string): CommandStarted {
  const details = { command: { start: command, omitted: 0, end: "" } };
  return { kind: "tool_started", toolUseId, name: "Bash", summary: command, details };
}

/** The end of a command that succeeded and printed this, as its agent reports it. */
export function commandEnd(toolUseId: string, output: string): CommandFinished {
  const details = { output: { start: output, omitted: 0, end: "" }, exitCode: 0 };
  return { kind: "tool_finished", toolUseId, isError: false, details };
}

/** Adds an event with the next number to a conversation in memory. */
function storeInMemory(
  stored: MemoryConversation,
  turnId: string,
  content: StoredContent,
): ConversationEvent {
  const at = new Date().toISOString();
  const event: ConversationEvent = {
    number: stored.events.length + 1,
    at,
    turnId,
    ...shownContentOf(content),
  };
  stored.events.push(event);
  stored.contents.push(content);
  stored.conversation.updatedAt = at;
  return event;
}

/** The front end's view of a conversation in memory. */
function viewOf(stored: MemoryConversation): Conversation {
  const isRunning = stored.turns.some((turn) => turn.state === "running");
  const view: Conversation = {
    ...stored.conversation,
    state: isRunning ? "running" : "idle",
  };
  const model = stored.turns.at(-1)?.model;
  if (model !== undefined) {
    view.model = model;
  }
  return view;
}

/** A turn's listener as a test calls it: the events take the next number unless it gives one. */
export type ReportingListener = {
  onEvent(event: AgentEvent, sequence?: number): void;
  onLost(message?: string): void;
  onNotReceived(): void;
  onDetached(): void;
};

/** A turn the fake gateway received, with the listener that reports about it. */
export type GivenTurn = { agent: string; turn: ConfiguredTurn; listener: ReportingListener };

/** A turn of a former core that the fake gateway follows. */
export type FollowedTurn = { agent: string; turn: UnfinishedTurn; listener: ReportingListener };

/** Numbers the events that a test reports from this one, as an agent does. */
function reporting(listener: TurnListener, lastSequence: number): ReportingListener {
  let last = lastSequence;
  return {
    onEvent: (event, sequence = last + 1): void => {
      last = sequence;
      listener.onEvent(event, sequence);
    },
    onLost: (message = "The agent stopped, turn lost."): void => {
      listener.onLost(message);
    },
    onNotReceived: (): void => {
      listener.onNotReceived();
    },
    onDetached: (): void => {
      listener.onDetached();
    },
  };
}

/** An agent's side played by the test: it records the turns and the stops it receives. */
export class FakeTurnGateway implements TurnGateway {
  /** The refusal it answers; undefined when the agent can take a turn. */
  refused: ApiError | undefined;
  /** The models that no agent offers, by name. */
  readonly notOffered = new Set<string>();
  /** True when its agents are too old to receive files. */
  isTooOldForFiles = false;
  /** What it says of every agent's configuration. */
  configuration: ResolvedConfiguration = { kind: "default" };
  /** Why every message must wait; undefined when they can start. */
  waiting: string | undefined;
  /** True once every turn of the former core was given to follow(). */
  isOpen = false;
  /** The turns of the former core. */
  readonly followed: FollowedTurn[] = [];
  /** What was said to be stored, in order. */
  readonly acknowledged: { turnId: string; sequence: number }[] = [];
  /** What stop() answers. */
  isTakingStops = true;
  readonly #listeners: ((agent: string) => void)[] = [];
  /** Called by start() before it returns, for what happens meanwhile. */
  onStart: (given: GivenTurn) => void = () => {};
  readonly given: GivenTurn[] = [];
  /** The stops asked, those of the abandoned turns included. */
  readonly stops: { agent: string; turnId: string }[] = [];
  /** The turns that the service ended itself, by id. */
  readonly abandoned: string[] = [];
  /** What answer() answers. */
  isTakingAnswers = true;
  /** Called by answer() before it answers, for what happens meanwhile. */
  onAnswer: () => void = () => {};
  readonly answers: { agent: string; message: QuestionAnswer }[] = [];

  /** The refusal the test chose. */
  refusal(_agent: string): ApiError | undefined {
    return this.refused;
  }

  /** A refusal that names the model, when the test says that it is not offered. */
  modelRefusal(agent: string, model: string): ApiError | undefined {
    let refusal: ApiError | undefined;
    if (this.notOffered.has(model)) {
      refusal = { code: "model_not_offered", message: `${agent} does not offer ${model}` };
    }
    return refusal;
  }

  /** A refusal of the files, when the test says that the agents are too old. */
  attachmentsRefusal(agent: string): ApiError | undefined {
    let refusal: ApiError | undefined;
    if (this.isTooOldForFiles) {
      refusal = { code: "agent_needs_update", message: `${agent} is too old for files` };
    }
    return refusal;
  }

  /** The configuration the test chose. */
  configurationOf(_agent: string): ResolvedConfiguration {
    return this.configuration;
  }

  /** The same process for every agent. */
  instanceOf(_agent: string): string | undefined {
    return "7c9e6679-7425-40de-944b-e07fc1f90ae7";
  }

  /** The reason the test chose. */
  waitReason(_agent: string, _model?: string): string | undefined {
    return this.waiting;
  }

  /** Keeps the listener for change(). */
  onChange(listener: (agent: string) => void): void {
    this.#listeners.push(listener);
  }

  /** Says that this agent changed, such as when it connects. */
  change(agent: string): void {
    for (const listener of this.#listeners) {
      listener(agent);
    }
  }

  /** Records that the turns of the former core are known. */
  open(): void {
    this.isOpen = true;
  }

  /** Records the turn. */
  start(agent: string, turn: ConfiguredTurn, listener: TurnListener): void {
    const given = { agent, turn, listener: reporting(listener, 0) };
    this.given.push(given);
    this.onStart(given);
  }

  /** Records the turn of a former core. */
  follow(agent: string, turn: UnfinishedTurn, listener: TurnListener): void {
    this.followed.push({ agent, turn, listener: reporting(listener, turn.lastSequence) });
  }

  /** Records what is stored. */
  acknowledge(turnId: string, sequence: number): void {
    this.acknowledged.push({ turnId, sequence });
  }

  /** Records the stop. */
  stop(agent: string, turnId: string): boolean {
    this.stops.push({ agent, turnId });
    return this.isTakingStops;
  }

  /** Records the stop, and that the turn is abandoned. */
  abandon(agent: string, turnId: string): void {
    this.stop(agent, turnId);
    this.abandoned.push(turnId);
  }

  /** Records the user's answer. */
  answer(agent: string, message: QuestionAnswer): boolean {
    this.answers.push({ agent, message });
    this.onAnswer();
    return this.isTakingAnswers;
  }

  /** The turn given at this position, from 0; throws when there is none. */
  turnAt(index: number): GivenTurn {
    const given = this.given[index];
    if (given === undefined) {
      throw new Error(`only ${this.given.length} turns were given`);
    }
    return given;
  }
}

/** The conversations' service on an in-memory store and a fake gateway, all visible to the test. */
export type ServiceUnderTest = {
  service: ConversationsService;
  store: InMemoryConversationStore;
  gateway: FakeTurnGateway;
  events: EventStream;
};

/** Builds a service on this store, empty unless given, and an agent that takes every turn. */
export function serviceUnderTest(store = new InMemoryConversationStore()): ServiceUnderTest {
  const gateway = new FakeTurnGateway();
  const events = new EventStream();
  const service = new ConversationsService(store, gateway, events);
  return { service, store, gateway, events };
}

/** The events a subscriber received, in order. */
export function followed(events: EventStream, conversationId: string): ConversationEvent[] {
  const received: ConversationEvent[] = [];
  events.subscribe(conversationId, {
    onEvent: (event) => {
      received.push(event);
    },
    onClose: () => {},
  });
  return received;
}

/** Lets the work already queued finish, with fake timers, without reaching any delay. */
export async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

/** A core whose agent "demo" is online and takes turns, with a signed-in browser. */
export type ConversationCore = {
  core: RunningCore;
  store: InMemoryConversationStore;
  registry: AgentRegistry;
  /** The fake connection of the agent, whose send() is a spy. */
  connection: AgentConnection;
  headers: Record<string, string>;
};

/** Starts a core on an in-memory store, with the agent "demo" online and the agent "away" offline. */
export async function startConversationCore(
  overrides: Partial<AgentConnection> = {},
): Promise<ConversationCore> {
  const registry = new AgentRegistry(agentTokens({ demo: "token-demo", away: "token-away" }));
  const connection = fakeConnection("i1", overrides);
  registry.accept("demo", connection);
  const store = new InMemoryConversationStore();
  const core = await startCore({
    registry,
    conversationStore: store,
    attachmentStore: store.attachments,
  });
  return { core, store, registry, connection, headers: await signIn(core) };
}

/** Sends this file to this core, as the page does. */
export function postAttachment(
  coreUrl: string,
  headers: Record<string, string>,
  name: string,
  content: Buffer,
): Promise<Response> {
  return fetch(`${coreUrl}/api/attachments`, {
    method: "POST",
    headers: {
      ...headers,
      "content-type": "application/octet-stream",
      "x-attachment-name": encodeURIComponent(name),
    },
    body: new Uint8Array(content),
  });
}

/** Posts this JSON body with these headers. */
export function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** What separates two frames of an SSE stream. */
const FRAME_END = "\n\n";

/** A browser that follows a conversation: it reads the SSE frames one by one. */
export class BrowserStream {
  readonly response: Response;
  readonly #reader: ReadableStreamDefaultReader<string>;
  readonly #abort: AbortController;
  #text = "";

  /** A browser that received this response, and leaves with this controller. */
  constructor(response: Response, abort: AbortController) {
    if (response.body === null) {
      throw new Error("the response has no body");
    }
    this.response = response;
    this.#reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    this.#abort = abort;
  }

  /** The next frame, without its end; undefined once the core ended the stream. */
  async nextFrame(): Promise<string | undefined> {
    let isOver = false;
    while (!isOver && !this.#text.includes(FRAME_END)) {
      const { value, done } = await this.#reader.read();
      this.#text += value ?? "";
      isOver = done;
    }
    let frame: string | undefined;
    if (!isOver) {
      const end = this.#text.indexOf(FRAME_END);
      frame = this.#text.slice(0, end);
      this.#text = this.#text.slice(end + FRAME_END.length);
    }
    return frame;
  }

  /** The next events, this many or fewer if the stream ends; throws when an id is not its event's number. */
  async read(count: number): Promise<ConversationEvent[]> {
    const events: ConversationEvent[] = [];
    let isOver = false;
    while (!isOver && events.length < count) {
      const frame = await this.nextFrame();
      isOver = frame === undefined;
      if (frame !== undefined && !frame.startsWith(":")) {
        const [, id, data] = /^id: (\d+)\ndata: (.*)$/.exec(frame) ?? [];
        const event = ConversationEventSchema.parse(JSON.parse(data ?? "null"));
        if (Number(id) !== event.number) {
          throw new Error(`the event ${event.number} has the id ${id}`);
        }
        events.push(event);
      }
    }
    return events;
  }

  /** Closes the connection, as a browser that leaves the page. */
  leave(): void {
    this.#abort.abort();
  }
}

/** Follows this conversation, after this event when given; resolves with the headers of the answer. */
export async function followConversation(
  core: RunningCore,
  headers: Record<string, string>,
  id: string,
  lastEventId?: string,
): Promise<BrowserStream> {
  const abort = new AbortController();
  const allHeaders = { ...headers };
  if (lastEventId !== undefined) {
    allHeaders["last-event-id"] = lastEventId;
  }
  const url = `${core.url}/api/conversations/${id}/events`;
  const response = await fetch(url, { headers: allHeaders, signal: abort.signal });
  return new BrowserStream(response, abort);
}

/** The numbers of these events. */
export function numbersOf(events: ConversationEvent[]): number[] {
  return events.map((event) => event.number);
}

/** The whole numbers from the first to the last, both included. */
export function range(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

/** What a test puts in a repository: a text, bytes, an executable script, a link or a submodule. */
export type TestFile =
  string | Buffer | { script: string } | { link: string } | { submodule: true };

/** The tree of a commit that holds these files, by path. */
export function treeOf(contents: Record<string, TestFile>): RepositoryTree {
  const files: TreeFile[] = [];
  const buffers = new Map<string, Buffer>();
  for (const [path, content] of Object.entries(contents)) {
    let kind: TreeFile["kind"] = "file";
    let bytes = Buffer.alloc(0);
    if (typeof content === "object" && "submodule" in content) {
      kind = "submodule";
    } else if (typeof content === "string" || Buffer.isBuffer(content)) {
      bytes = Buffer.from(content);
    } else if ("link" in content) {
      kind = "link";
      bytes = Buffer.from(content.link);
    } else {
      bytes = Buffer.from(content.script);
    }
    const isExecutable = typeof content === "object" && "script" in content;
    files.push({ path, kind, isExecutable, size: bytes.length, objectId: path });
    buffers.set(path, bytes);
  }
  return {
    files,
    read: (wanted) => Promise.resolve(wanted.map((file) => buffers.get(file.path) ?? Buffer.of())),
  };
}

/** The settings of a profile that says only what it must. */
export const SETTINGS: AgentSettings = {
  effort: "high",
};

/** The profile.yaml of these settings. */
export const PROFILE_TEXT = "effort: high\n";

/** The profile named "base" that every repository of the tests holds. */
export const BASE_PROFILE: Record<string, TestFile> = { "base/profile.yaml": PROFILE_TEXT };

/** The commit that the tests read. */
export const COMMIT = "3f2a91c0d4e5f60718293a4b5c6d7e8f90a1b2c3";

/** A SKILL.md with this name and this description. */
export function skillDocument(name: string, description = `How to ${name}`): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\nDo it well.\n`;
}

/** What the test's Git host does with a request, before Git answers it. */
export type GitHostBehavior = {
  /** The password it asks for; none when absent. */
  token?: string;
  /** Answers every request with this status. */
  status?: number;
  /** Never answers. */
  isSilent?: boolean;
};

/** A Git host on a free local port, which serves one repository at <url>. */
export type GitHost = {
  /** The address of the repository. */
  url: string;
  /** Changed by a test between two requests. */
  behavior: GitHostBehavior;
  /** The Authorization header of every request, undefined when it had none. */
  authorizations: (string | undefined)[];
  /** Commits exactly these files on this branch, and gives the commit. */
  commit(files: Record<string, TestFile>, branch?: string): string;
  close(): Promise<void>;
};

/** Git's environment for the tests: no configuration of the machine, and always the same author. */
const TEST_GIT_ENVIRONMENT: NodeJS.ProcessEnv = {
  PATH: process.env["PATH"],
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.test",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.test",
};

/** Starts a Git host, whose repository has no commit yet; it stops at the end of the test. */
export async function startGitHost(
  behavior: GitHostBehavior = {},
  objectFormat = "sha1",
): Promise<GitHost> {
  const root = mkdtempSync(join(tmpdir(), "shepod-git-host-"));
  const bare = join(root, "config.git");
  execFileSync("git", ["init", "--quiet", "--bare", `--object-format=${objectFormat}`, bare], {
    env: TEST_GIT_ENVIRONMENT,
  });
  const host: GitHost = {
    url: "",
    behavior,
    authorizations: [],
    commit: (files, branch = "main") => commitFiles(bare, files, branch),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          rmSync(root, { recursive: true, force: true });
          resolve();
        });
      }),
  };
  const server = createHttpServer((request, response) => {
    host.authorizations.push(request.headers.authorization);
    const { token, status, isSilent } = host.behavior;
    const password = Buffer.from(request.headers.authorization?.split(" ")[1] ?? "", "base64")
      .toString()
      .split(":")[1];
    if (status !== undefined) {
      response.writeHead(status, { location: "http://elsewhere.test/" }).end();
    } else if (token !== undefined && password !== token) {
      response.writeHead(401, { "www-authenticate": "Basic" }).end();
    } else if (isSilent !== true) {
      serveGit(root, request, response);
    }
  });
  await new Promise<void>((resolve) => {
    server.listen(0, LOOPBACK, resolve);
  });
  const { port } = server.address() as AddressInfo;
  host.url = `http://127.0.0.1:${port}/config.git`;
  onTestFinished(() => host.close());
  return host;
}

/** Commits these files, and only them, on this branch of a bare repository, without a checkout. */
function commitFiles(bare: string, files: Record<string, TestFile>, branch: string): string {
  const index = join(bare, "test-index");
  const env = { ...TEST_GIT_ENVIRONMENT, GIT_DIR: bare, GIT_INDEX_FILE: index };

  /** Runs Git in the bare repository and gives its answer. */
  function git(args: string[], input: string | Buffer = ""): string {
    return execFileSync("git", args, { env, input }).toString().trim();
  }

  rmSync(index, { force: true });
  for (const [path, content] of Object.entries(files)) {
    let mode = "100644";
    let objectId = COMMIT;
    if (typeof content === "string" || Buffer.isBuffer(content)) {
      objectId = git(["hash-object", "-w", "--stdin"], content);
    } else if ("script" in content) {
      mode = "100755";
      objectId = git(["hash-object", "-w", "--stdin"], content.script);
    } else if ("link" in content) {
      mode = "120000";
      objectId = git(["hash-object", "-w", "--stdin"], content.link);
    } else {
      mode = "160000";
    }
    git(["update-index", "--add", "--cacheinfo", `${mode},${objectId},${path}`]);
  }
  const commit = git(["commit-tree", git(["write-tree"]), "-m", `Change ${randomUUID()}`]);
  git(["update-ref", `refs/heads/${branch}`, commit]);
  return commit;
}

/** Answers a request with Git's own CGI program, for the repositories of this folder. */
function serveGit(root: string, request: IncomingMessage, response: ServerResponse): void {
  const url = new URL(request.url ?? "/", "http://localhost");
  const backend = spawn("git", ["http-backend"], {
    env: {
      ...TEST_GIT_ENVIRONMENT,
      GIT_PROJECT_ROOT: root,
      GIT_HTTP_EXPORT_ALL: "1",
      REQUEST_METHOD: request.method,
      PATH_INFO: url.pathname,
      QUERY_STRING: url.search.slice(1),
      CONTENT_TYPE: request.headers["content-type"] ?? "",
      HTTP_CONTENT_ENCODING: request.headers["content-encoding"] ?? "",
      HTTP_GIT_PROTOCOL: String(request.headers["git-protocol"] ?? ""),
    },
  });
  request.pipe(backend.stdin);
  const chunks: Buffer[] = [];
  backend.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
  backend.on("close", () => {
    const answer = Buffer.concat(chunks);
    const end = answer.indexOf("\r\n\r\n");
    let status = 200;
    for (const line of answer.subarray(0, end).toString().split("\r\n")) {
      const [name = "", value = ""] = line.split(": ");
      if (name === "Status") {
        status = Number(value.split(" ")[0]);
      } else {
        response.setHeader(name, value);
      }
    }
    response.writeHead(status).end(answer.subarray(end + 4));
  });
}

/** The configuration store of the tests, in memory; it fails while the test says so. */
export class InMemoryConfigurationStore extends ConfigurationStore {
  stored: StoredConfiguration | undefined;
  isFailing = false;

  /** What was saved last, if it comes from this branch of this repository. */
  override load(url: string, branch: string): Promise<StoredConfiguration | undefined> {
    this.#check();
    let found: StoredConfiguration | undefined;
    if (this.stored?.url === url && this.stored.branch === branch) {
      found = this.stored;
    }
    return Promise.resolve(found);
  }

  /** Replaces what was saved. */
  override save(configuration: StoredConfiguration): Promise<void> {
    this.#check();
    this.stored = configuration;
    return Promise.resolve();
  }

  /** Throws while the store fails. */
  #check(): void {
    if (this.isFailing) {
      throw new StoreUnavailableError("ECONNREFUSED", false);
    }
  }
}

/** A reading of the five hours of the agent "demo", 42% used, with the given fields replaced. */
export function storedQuota(overrides: Partial<StoredQuota> = {}): StoredQuota {
  return {
    agent: "demo",
    provider: "claude-code",
    account: "a".repeat(64),
    minutes: 300,
    usedPercent: 42,
    resetsAt: new Date("2026-12-27T15:00:00Z"),
    readAt: new Date("2026-12-27T12:00:00Z"),
    ...overrides,
  };
}

/** The store of the quotas of the tests, in memory; it fails while the test says so. */
export class InMemoryQuotaStore extends QuotaStore {
  quotas: StoredQuota[] = [];
  isFailing = false;
  /** What each write waits for. */
  gate: Promise<unknown> = Promise.resolve();

  /** Everything that is kept. */
  override load(): Promise<StoredQuota[]> {
    return new Promise((resolve) => {
      this.#check();
      resolve([...this.quotas]);
    });
  }

  /** Replaces these windows of the agent, and drops those of its former account. */
  override async save(agent: string, quotas: StoredQuota[]): Promise<void> {
    await this.gate;
    this.#check();
    const [first] = quotas;
    const kept = this.quotas.filter((former) => {
      const isSameAccount = former.provider === first?.provider && former.account === first.account;
      const isReplaced = quotas.some(({ minutes }) => minutes === former.minutes);
      return former.agent !== agent || (isSameAccount && !isReplaced);
    });
    this.quotas = [...kept, ...quotas];
  }

  /** Throws while the store fails. */
  #check(): void {
    if (this.isFailing) {
      throw new StoreUnavailableError("ECONNREFUSED", false);
    }
  }
}

/** A repository of the tests, in memory: its commits are given by the test. */
export class FakeSource implements ConfigurationSource {
  commit = COMMIT;
  files: Record<string, TestFile> = {};
  /** Why every call fails; undefined when they work. */
  failure: string | undefined;
  /** What each call waits for before it answers. */
  gate: Promise<unknown> = Promise.resolve();
  /** The number of checks, and of downloads. */
  checks = 0;
  downloads = 0;

  /** The current commit. */
  async latestCommit(): Promise<string> {
    this.checks += 1;
    await this.gate;
    this.#check();
    return this.commit;
  }

  /** The current files. */
  async readTree<Result>(
    _signal: AbortSignal,
    work: (commit: string, tree: RepositoryTree) => Promise<Result>,
  ): Promise<Result> {
    this.downloads += 1;
    this.#check();
    return work(this.commit, treeOf(this.files));
  }

  /** Throws while the source fails. */
  #check(): void {
    if (this.failure !== undefined) {
      throw new RepositoryError(this.failure);
    }
  }
}

/** A second commit, after COMMIT. */
export const NEXT_COMMIT = "a".repeat(40);

/** The repository that the tests follow. */
export const REPOSITORY = { url: "https://git.example.test/config.git", branch: "main" };

/** A configuration's service, on a source and a store that the test controls. */
export type ConfigurationUnderTest = {
  service: ConfigurationService;
  source: FakeSource;
  store: InMemoryConfigurationStore;
};

/** Builds a service whose repository holds this shepod.yaml and these files; nothing is read yet. */
export function configurationUnderTest(
  agents: string,
  files: Record<string, TestFile> = {},
  store = new InMemoryConfigurationStore(),
): ConfigurationUnderTest {
  const source = new FakeSource();
  source.files = { ...BASE_PROFILE, "shepod.yaml": `version: 2\nagents: ${agents}\n`, ...files };
  const service = new ConfigurationService({ ...REPOSITORY, source }, store);
  onTestFinished(() => {
    service.onModuleDestroy();
  });
  return { service, source, store };
}

/** A profile in the folder "p", whose sub-agent "code-reviewer" has this line in its header. */
export function profileWithSubagent(line: string): Record<string, TestFile> {
  const header = `name: code-reviewer\ndescription: Reviews\n${line}`;
  return {
    "p/profile.yaml": PROFILE_TEXT,
    "p/agents/reviewer.md": `---\n${header}\n---\nYou review.\n`,
  };
}

/** Closes this application when the test ends, even if it never listened. */
export function stopApplicationAfterTest(app: NestExpressApplication): void {
  onTestFinished(() => app.close());
}

/** Closes this core when the test ends, and gives it back. */
export function stopAfterTest(core: RunningCore): RunningCore {
  onTestFinished(() => core.close());
  return core;
}

/** A core that follows a repository of its own, already read, with a signed-in browser. */
export type ConfiguredCore = {
  core: RunningCore;
  host: GitHost;
  /** The address of the repository. */
  url: string;
  headers: Record<string, string>;
};

/** Starts a core with the agents "demo" and "away", whose repository holds this shepod.yaml and these files. */
export async function startConfiguredCore(
  agents: string,
  files: Record<string, TestFile> = {},
): Promise<ConfiguredCore> {
  const host = await startGitHost();
  const rootFile = `version: 2\nagents: ${agents}\n`;
  host.commit({ ...BASE_PROFILE, "shepod.yaml": rootFile, ...files }, "main");
  const configurationRepository = { url: host.url, branch: "main" };
  const registry = new AgentRegistry(agentTokens({ demo: "token-demo", away: "token-away" }));
  const config = testConfig({ configurationRepository });
  const core = stopAfterTest(await startCore({ registry, config }));
  // The check of the startup, or one more right after it: read either way.
  await core.app.get(ConfigurationService).check();
  return { core, host, url: host.url, headers: await signIn(core) };
}

/** The sharing version as an earlier core stored it, with `provider` and `model` in its settings. */
export function packedWithProviderAndModel(): PackedConfiguration {
  const packed = structuredClone(packConfiguration(sharingConfiguration()));
  for (const { result } of packed.configuration.agents) {
    if (result.kind === "ready") {
      Object.assign(result.content.settings, { provider: "claude", model: "claude-opus-5-6" });
    }
  }
  return packed;
}

/** The sharing version as an earlier core stored it, with `permissions` in its settings. */
export function packedWithPermissions(): PackedConfiguration {
  const packed = structuredClone(packConfiguration(sharingConfiguration()));
  for (const { result } of packed.configuration.agents) {
    if (result.kind === "ready") {
      Object.assign(result.content.settings, { permissions: "read-only" });
    }
  }
  return packed;
}

/** The sharing version as an earlier core stored it, whose sub-agents say only their name and their description. */
export function packedWithDescribedSubagents(): PackedConfiguration {
  const packed = structuredClone(packConfiguration(sharingConfiguration()));
  for (const { result } of packed.configuration.agents) {
    if (result.kind === "ready") {
      Object.assign(result.content, { subagents: [{ name: "a", description: "d" }] });
    }
  }
  return packed;
}

/** A version where two agents share a file, the second one has a sub-agent, and a third one is refused. */
export function sharingConfiguration(): RepositoryConfiguration {
  const shared = { path: "skills/a/SKILL.md", content: "c2hhcmVk", isExecutable: false };
  const own = { path: "skills/b/run.sh", content: "b3du", isExecutable: true };
  const content = { settings: SETTINGS, skills: [], subagents: [] };
  const subagent = {
    name: "reviewer",
    description: "Reviews the code",
    tools: ["Read", "Grep"],
    maxTurns: 30,
    instructions: "Review.",
  };
  return {
    commit: COMMIT,
    agents: [
      {
        name: "a",
        skillFolders: [],
        result: { kind: "ready", content: { ...content, files: [shared] } },
      },
      {
        name: "b",
        skillFolders: [],
        result: {
          kind: "ready",
          content: { ...content, subagents: [subagent], files: [shared, own] },
        },
      },
      { name: "c", skillFolders: [], result: { kind: "refused", message: "wrong" } },
    ],
    skills: [],
  };
}

/** A configuration that holds one file for each of these texts. */
export function configurationWithFiles(...texts: string[]): TurnConfiguration {
  const files = texts.map((text, index) => ({
    path: `skills/s${index}/SKILL.md`,
    content: Buffer.from(text).toString("base64"),
    isExecutable: false,
  }));
  return { commit: COMMIT, settings: SETTINGS, subagents: [], files };
}

/** The texts that a message to an agent carries, undefined for a file known by its digest only. */
export function contentsOf(message: ConfigurationMessage | undefined): (string | undefined)[] {
  const contents = message?.files.map((file) => file.content) ?? [];
  return contents.map((content) => {
    let text: string | undefined;
    if (content !== undefined) {
      text = Buffer.from(content, "base64").toString();
    }
    return text;
  });
}

/** Keeps every message that this socket receives from now on, parsed. */
export function collectMessages(ws: WebSocket): unknown[] {
  const messages: unknown[] = [];
  ws.on("message", (data) => {
    // ws gives a Buffer: its binaryType stays "nodebuffer", never ArrayBuffer nor fragments.
    // eslint-disable-next-line @typescript-eslint/no-base-to-string
    messages.push(JSON.parse(data.toString()));
  });
  return messages;
}

/** What this service gives the agent "demo", which must be usable. */
export function readyConfiguration(service: ConfigurationService): {
  configuration: TurnConfiguration;
} {
  const resolved = service.resolve("demo");
  if (resolved.kind !== "ready") {
    throw new Error("the agent has no configuration");
  }
  return { configuration: resolved.configuration };
}

/** The messages that an agent of this version of the contract accepts, from its committed file. */
export function readCoreMessageContract(version: number): z.ZodType {
  const file = `../../common/contracts/agent-protocol.v${version}.schema.json`;
  const contract = z
    .object({ coreMessage: z.record(z.string(), z.unknown()) })
    .parse(JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")));
  return z.fromJSONSchema(contract.coreMessage);
}

/** A JSON Schema committed in schemas/, parsed; undefined when missing, to fail with the message. */
export function readCommittedSchema(fileName: string): unknown {
  const url = new URL(`../../../schemas/${fileName}`, import.meta.url);
  let schema: unknown;
  if (existsSync(url)) {
    schema = JSON.parse(readFileSync(url, "utf8"));
  }
  return schema;
}

/** What the failure of a comparison with a committed JSON Schema tells to do. */
export const OUTDATED_SCHEMA_MESSAGE =
  "run `pnpm --filter @jbwittner/shepod-core schemas`, then `pnpm format`";

/** What an agent answers when nothing changed in a folder that holds one file. */
export const NO_CHANGES: Changes = {
  repositories: [],
  omittedRepositories: 0,
  looseFiles: ["notes.md"],
  omittedLooseFiles: 0,
  isSearchCut: false,
};

/** The changes of the agent "demo", online through a fake connection, and the last request it received. */
export type ChangesUnderTest = {
  registry: AgentRegistry;
  changes: AgentChanges;
  connection: AgentConnection;
  lastRequest(): ChangesRequest;
};

/** Builds the changes of an online agent whose connection has these fields replaced. */
export function changesUnderTest(overrides: Partial<AgentConnection> = {}): ChangesUnderTest {
  const registry = new AgentRegistry(agentTokens({ demo: "token-demo" }));
  const connection = fakeConnection("i1", overrides);
  registry.accept("demo", connection);
  return {
    registry,
    changes: new AgentChanges(registry),
    connection,
    lastRequest: () => lastChangesRequest(connection),
  };
}

/** The last changes_request that this fake connection sent; checked against the contract. */
export function lastChangesRequest(connection: AgentConnection): ChangesRequest {
  return ChangesRequestSchema.parse(vi.mocked(connection.send).mock.lastCall?.[0]);
}

/** The end of an image in the tests: enough bytes for its header to be complete. */
const IMAGE_REST = Buffer.alloc(16);

/** A number on this many bytes, the highest first. */
function bigEndian(value: number, length: number): Buffer {
  const bytes = Buffer.alloc(length);
  bytes.writeUIntBE(value, 0, length);
  return bytes;
}

/** A number on this many bytes, the lowest first. */
function littleEndian(value: number, length: number): Buffer {
  return bigEndian(value, length).reverse();
}

/** The start of a PNG of these dimensions. */
export function pngOf(width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const header = [bigEndian(13, 4), Buffer.from("IHDR"), bigEndian(width, 4), bigEndian(height, 4)];
  return Buffer.concat([signature, ...header, IMAGE_REST]);
}

/** The start of a GIF of these dimensions. */
export function gifOf(width: number, height: number): Buffer {
  const sides = [littleEndian(width, 2), littleEndian(height, 2)];
  return Buffer.concat([Buffer.from("GIF89a"), ...sides, IMAGE_REST]);
}

/** The start of a JPEG of these dimensions, after segments with these contents. */
export function jpegOf(width: number, height: number, contents: Buffer[] = []): Buffer {
  const segments = contents.map((content) =>
    Buffer.concat([Buffer.from([0xff, 0xe1]), bigEndian(content.length + 2, 2), content]),
  );
  const frame = [Buffer.from([0xff, 0xc2]), bigEndian(17, 2), Buffer.from([8])];
  const sides = [bigEndian(height, 2), bigEndian(width, 2)];
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...segments, ...frame, ...sides, IMAGE_REST]);
}

/** The start of a WebP of these dimensions, whose first chunk is of this kind. */
export function webpOf(kind: "VP8 " | "VP8L" | "VP8X", width: number, height: number): Buffer {
  let chunk: Buffer;
  if (kind === "VP8 ") {
    const start = Buffer.from([0, 0, 0, 0x9d, 0x01, 0x2a]);
    // The two highest bits scale the image, and are not part of the side.
    const sides = [littleEndian(width + 0x4000, 2), littleEndian(height, 2)];
    chunk = Buffer.concat([start, ...sides]);
  } else if (kind === "VP8L") {
    const sides = littleEndian(width - 1 + (height - 1) * 2 ** 14, 4);
    chunk = Buffer.concat([Buffer.from([0x2f]), sides]);
  } else {
    chunk = Buffer.concat([
      Buffer.alloc(4),
      littleEndian(width - 1, 3),
      littleEndian(height - 1, 3),
    ]);
  }
  const riff = [Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP")];
  return Buffer.concat([
    ...riff,
    Buffer.from(kind),
    littleEndian(chunk.length, 4),
    chunk,
    IMAGE_REST,
  ]);
}

/** The deletions that the agents of a store still have to do, with "demo" online through a fake connection. */
export type DeletionsUnderTest = {
  registry: AgentRegistry;
  deletions: AgentDeletions;
  connection: AgentConnection;
  store: InMemoryConversationStore;
  /** Stores a conversation of this agent, then deletes it; gives its id. */
  deleteOne(agent?: string): Promise<string>;
};

/** Builds the deletions of an online agent whose connection has these fields replaced. */
export function deletionsUnderTest(overrides: Partial<AgentConnection> = {}): DeletionsUnderTest {
  const registry = new AgentRegistry(agentTokens({ demo: "token-demo", away: "token-away" }));
  const connection = fakeConnection("i1", overrides);
  registry.accept("demo", connection);
  const store = new InMemoryConversationStore();
  return {
    registry,
    deletions: new AgentDeletions(registry, store),
    connection,
    store,
    deleteOne: async (agent = "demo") => {
      const { id } = newConversation();
      await store.create({ ...newConversation(), id, agent });
      await store.delete(id);
      return id;
    },
  };
}
