import { execFileSync, spawn, type StdioOptions } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Duplex, PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";

import type {
  Options,
  PermissionResult,
  Query,
  SDKMessage,
  SDKSessionInfo,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import {
  type AgentEvent,
  type AgentSettings,
  type AgentStatus,
  type ChangedFileName,
  type ChangedRepository,
  ChangesAnswerSchema,
  type ChangesRequest,
  type ChangesResult,
  type ConfigurationMessage,
  type Hello,
  LossAnswerSchema,
  type LossResult,
  type LostRepository,
  MessageType,
  type ProfileFile,
  PROTOCOL_VERSION,
  type Question,
  type QuestionAnswer,
  type Subagent,
  type TurnEvent,
  TurnEventSchema,
  type TurnStart,
} from "@jbwittner/shepod-common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { expect, type Mock, onTestFinished, vi } from "vitest";
import { WebSocketServer } from "ws";

import { AgentModule, type AgentModuleOptions, prepareApp } from "../src/agent.module.ts";
import { ChangesReader, type ChangesReaderOptions } from "../src/changes/changes-reader.ts";
import { LossReader } from "../src/changes/loss-reader.ts";
import { DiskLock } from "../src/config/disk-lock.ts";
import type { AgentSecrets } from "../src/config/secrets.ts";
import { CoreConnection, type CoreConnectionOptions } from "../src/core-connection/connection.ts";
import { ConversationRemover } from "../src/deletion/conversation-remover.ts";
import type { ClaudeDriverOptions } from "../src/drivers/claude.ts";
import type { ClaudeSessionsSdk } from "../src/drivers/claude-sessions.ts";
import { subagentFiles } from "../src/drivers/claude-subagents.ts";
import { CodexDriver } from "../src/drivers/codex.ts";
import { CodexEvents, type FollowedTurn } from "../src/drivers/codex-events.ts";
import {
  type CodexProcess,
  createStartCodex,
  type StartCodex,
} from "../src/drivers/codex-process.ts";
import {
  CODEX_QUESTION,
  type CodexQuestion,
  readQuestions,
} from "../src/drivers/codex-questions.ts";
import { CodexClient, CodexRequestError } from "../src/drivers/codex-rpc.ts";
import { RunningTurn } from "../src/drivers/codex-running-turn.ts";
import {
  type CodexPass,
  CodexSession,
  type CodexSessionOptions,
} from "../src/drivers/codex-session.ts";
import { CodexTurnQuestions } from "../src/drivers/codex-turn-questions.ts";
import { EventQueue } from "../src/drivers/event-queue.ts";
import { Shutdown, type ShutdownOptions } from "../src/lifecycle/shutdown.ts";
import { ProfileStore } from "../src/profile/profile-store.ts";
import type { AgentDriver, DriverTurn, ReceivedAttachment } from "../src/turns/agent-driver.ts";
import { QuestionDesk, type QuestionResult } from "../src/turns/question-desk.ts";
import { TurnOutbox, type TurnReport } from "../src/turns/turn-outbox.ts";
import { TurnRunner, type TurnRunnerOptions } from "../src/turns/turn-runner.ts";

/**
 * Where the test servers listen, as the tests connect there: on every address, macOS may give a port
 * that another program holds on this one, and that program answers. The reverse was never seen.
 */
const LOOPBACK = "127.0.0.1";

/** The status a test agent "demo" gives, connected to the core. */
export const DEMO_STATUS: AgentStatus = {
  agent: "demo",
  agentVersion: "0.0.0",
  protocolVersion: PROTOCOL_VERSION,
  instanceId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  startedAt: "2026-12-20T10:00:00.000Z",
  connection: { state: "connected", since: "2026-12-20T10:00:01.000Z" },
};

/** An agent's HTTP API listening on a free local port; close() stops it as a SIGTERM would. */
export type RunningAgent = { url: string; app: NestExpressApplication; close(): Promise<void> };

/** Starts the HTTP API of a ready agent "demo" with token "token-demo", with the given options replaced. */
export async function startAgent(
  overrides: Partial<AgentModuleOptions> = {},
): Promise<RunningAgent> {
  const options: AgentModuleOptions = {
    status: () => DEMO_STATUS,
    missing: () => [],
    readToken: () => "token-demo",
    ...overrides,
  };
  const app = await NestFactory.create<NestExpressApplication>(AgentModule.register(options), {
    logger: false,
    abortOnError: false,
  });
  prepareApp(app);
  await app.listen(0);
  const url = await app.getUrl();
  return { url, app, close: (): Promise<void> => app.close() };
}

/** How the fake core answers: a welcome, nothing, a 401 or no answer to the upgrade, or a close after the hello. */
export type FakeCoreAnswer =
  | { kind: "welcome" }
  | { kind: "stuck" }
  | { kind: "silent" }
  | { kind: "unauthorized" }
  | { kind: "close"; code: number; reason: string };

/** A fake core listening on a free local port, and how to stop it. */
export type FakeCore = {
  url: string;
  /** Every message received, parsed, the hello first. */
  received: unknown[];
  /** Sends this text to every connected agent. */
  send(text: string): void;
  /** Pings every connected agent, and resolves once each has answered: it has then seen the ping. */
  ping(): Promise<void>;
  /** Closes every connection, as a core that restarts; the port stays open. */
  disconnect(): void;
  close(): Promise<void>;
};

/** The welcome of the core, as it is sent. */
export const WELCOME_TEXT: string = JSON.stringify({
  type: MessageType.welcome,
  protocolVersion: PROTOCOL_VERSION,
});

/** Starts a fake core that answers the hello of every connection the same way. */
export async function startFakeCore(answer: FakeCoreAnswer): Promise<FakeCore> {
  const server = createServer();
  const wss = new WebSocketServer({ noServer: true });
  const received: unknown[] = [];
  /** The connections left without an answer. */
  const upgrades: Duplex[] = [];

  server.on("upgrade", (request, socket, head) => {
    if (answer.kind === "stuck") {
      upgrades.push(socket);
      socket.on("error", () => {});
    } else if (answer.kind === "unauthorized") {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    } else {
      wss.handleUpgrade(request, socket, head, (ws) => {
        ws.on("message", (data) => {
          // ws gives a Buffer: its binaryType stays "nodebuffer".
          // eslint-disable-next-line @typescript-eslint/no-base-to-string
          received.push(JSON.parse(data.toString()));
        });
        ws.once("message", () => {
          if (answer.kind === "welcome") {
            ws.send(WELCOME_TEXT);
          } else if (answer.kind === "close") {
            ws.close(answer.code, answer.reason);
          }
        });
      });
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, LOOPBACK, resolve);
  });
  const { port } = server.address() as AddressInfo;

  /** Sends this text on every connection. */
  function send(text: string): void {
    for (const ws of wss.clients) {
      ws.send(text);
    }
  }

  /** Pings every connection, then waits for the answers. */
  async function ping(): Promise<void> {
    const answers = [...wss.clients].map(async (ws) => {
      const pong = once(ws, "pong");
      ws.ping();
      await pong;
    });
    await Promise.all(answers);
  }

  /** Closes every connection normally. */
  function disconnect(): void {
    for (const ws of wss.clients) {
      ws.close();
    }
  }

  /** Cuts every connection and stops listening. */
  function close(): Promise<void> {
    return new Promise((resolve) => {
      for (const ws of wss.clients) {
        ws.terminate();
      }
      for (const socket of upgrades) {
        socket.destroy();
      }
      server.close(() => {
        resolve();
      });
    });
  }

  return { url: `ws://127.0.0.1:${port}`, received, send, ping, disconnect, close };
}

/** A valid hello of the agent "demo". */
export const DEMO_HELLO: Hello = {
  type: MessageType.hello,
  agent: "demo",
  protocolVersion: PROTOCOL_VERSION,
  agentVersion: "0.0.0",
  instanceId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  knownContents: [],
  turns: [],
};

/** A connection of the agent "demo" to this address, with the given options replaced. */
export function connectionTo(
  url: string | undefined,
  overrides: Partial<CoreConnectionOptions> = {},
): CoreConnection {
  return new CoreConnection({
    url,
    hello: () => DEMO_HELLO,
    readToken: () => "t",
    onMessage: () => {},
    turns: () => [],
    onWelcome: () => true,
    onLost: () => {},
    answer: () => Promise.reject(new Error("nothing is answered here")),
    profiles: new ProfileStore(temporaryHome(), subagentFiles, "claude-code"),
    ...overrides,
  });
}

/** A turn the core gives, with the given fields replaced. */
export function turnStart(overrides: Partial<TurnStart> = {}): TurnStart {
  return {
    type: MessageType.turnStart,
    conversationId: "0b6f3c1e-6a53-4c39-9a53-0d2f3b8d1c01",
    turnId: "0b6f3c1e-6a53-4c39-9a53-0d2f3b8d1c0a",
    text: "Hello",
    hasHistory: false,
    ...overrides,
  };
}

/** The first turn of the demo conversation. */
export const FIRST: TurnStart = turnStart();

/** The turn after FIRST, in the same conversation. */
export const SECOND: TurnStart = turnStart({
  turnId: "0b6f3c1e-6a53-4c39-9a53-0d2f3b8d1c0b",
  text: "Next",
});

/** The turn after SECOND, in the same conversation. */
export const THIRD: TurnStart = turnStart({
  turnId: "0b6f3c1e-6a53-4c39-9a53-0d2f3b8d1c0d",
  text: "Last",
});

/** A turn of another conversation. */
export const OTHER: TurnStart = turnStart({
  conversationId: "0b6f3c1e-6a53-4c39-9a53-0d2f3b8d1c02",
  turnId: "0b6f3c1e-6a53-4c39-9a53-0d2f3b8d1c0c",
});

/** One turn a fake driver was asked to run, and what the test makes it do. */
export type FakeRun = {
  turn: DriverTurn;
  signal: AbortSignal;
  /** Whether the conversation's folder existed when the driver was started. */
  hadFolder: boolean;
  /** Whether nobody reads the events any more, or all were read. */
  isClosed(): boolean;
  /** Gives this event. */
  give(event: AgentEvent): void;
  /** Ends the turn, without any event of its own. */
  end(): void;
  /** Ends the turn by throwing this value. */
  fail(error: unknown): void;
};

/** A driver whose turns do nothing by themselves, not even stop: the test decides. */
export class FakeDriver implements AgentDriver {
  readonly runs: FakeRun[] = [];

  /** Records the turn and gives what the test makes it give. */
  runTurn(turn: DriverTurn, signal: AbortSignal): AsyncIterable<AgentEvent> {
    const events = new PassThrough({ objectMode: true });
    this.runs.push({
      turn,
      signal,
      hadFolder: existsSync(turn.folder),
      isClosed: () => events.destroyed,
      give: (event) => {
        events.write(event);
      },
      end: () => {
        events.end();
      },
      fail: (error) => {
        // Wrapped, since a stream accepts only an Error; unwrapped below.
        events.write({ thrown: error });
      },
    });
    return readEvents(events);
  }

  /** Does nothing: the test ends the turns. */
  close(): Promise<void> {
    return Promise.resolve();
  }
}

/** The events written in this stream, until its end or a value to throw. */
async function* readEvents(events: PassThrough): AsyncGenerator<AgentEvent> {
  for await (const item of events as AsyncIterable<AgentEvent | { thrown: unknown }>) {
    if ("thrown" in item) {
      throw item.thrown;
    }
    yield item;
  }
}

/** A runner on a fake driver and a new home folder, with everything it sent. */
export type TestRunner = {
  runner: TurnRunner;
  driver: FakeDriver;
  home: string;
  profiles: ProfileStore;
  sent: TurnReport[];
  /** The events sent for this turn, in order. */
  eventsOf(turn: TurnStart): AgentEvent[];
};

/** An empty folder that lasts one test. */
export function temporaryHome(): string {
  const home = mkdtempSync(join(tmpdir(), "shepod-home-"));
  onTestFinished(() => {
    // A test may leave folders that cannot be written, as a command of an agent does.
    execFileSync("chmod", ["-R", "u+rwX", home]);
    rmSync(home, { recursive: true, force: true });
  });
  return home;
}

/** The source of the disk's lock, as a URL that another Node process can import. */
const DISK_LOCK_SOURCE = new URL("../src/config/disk-lock.ts", import.meta.url).href;

/** What the other process prints once it holds the lock. */
const LOCK_HELD_LINE = "locked";

/** The period of the timer that keeps the other process running. */
const KEEP_ALIVE_MS = 1000;

/** Has another Node process take the lock of this home; kill() ends it with SIGKILL, and waits for it. */
export async function holdDiskLockElsewhere(home: string): Promise<{ kill(): Promise<void> }> {
  // The lock stays in a variable that the timer reads, so that it is never collected.
  const script = `
    import { DiskLock } from ${JSON.stringify(DISK_LOCK_SOURCE)};
    const lock = new DiskLock(${JSON.stringify(home)});
    if (lock.tryLock()) {
      console.log(${JSON.stringify(LOCK_HELD_LINE)});
      setInterval(() => lock, ${KEEP_ALIVE_MS});
    }
  `;
  const holder = spawn(
    process.execPath,
    ["--conditions=source", "--input-type=module", "--eval", script],
    // In the agent's folder, so that the common module is found.
    { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: ["ignore", "pipe", "inherit"] },
  );
  const ended = new Promise<void>((resolve) => {
    holder.once("exit", () => {
      resolve();
    });
  });
  /** Kills the holder as a crash would, without leaving it any time to free the lock. */
  async function kill(): Promise<void> {
    holder.kill("SIGKILL");
    await ended;
  }
  onTestFinished(kill);
  await new Promise<void>((resolve, reject) => {
    holder.stdout.once("data", () => {
      resolve();
    });
    void ended.then(() => {
      reject(new Error("the other process did not take the lock"));
    });
  });
  return { kill };
}

/** A lock on the disk of this home, freed at the end of the test. */
export function lockOn(home: string): DiskLock {
  const lock = new DiskLock(home);
  onTestFinished(() => {
    lock.release();
  });
  return lock;
}

/** Leaves this file in this home where Codex keeps its login, empty by default, and gives its path. */
export function writeCodexLogin(home: string, content = ""): string {
  const folder = join(home, ".codex");
  mkdirSync(folder, { recursive: true });
  const login = join(folder, "auth.json");
  writeFileSync(login, content);
  return login;
}

/** Leaves an empty file in this home where Claude Code keeps its login, and gives its path. */
export function writeClaudeLogin(home: string): string {
  const folder = join(home, ".claude");
  mkdirSync(folder, { recursive: true });
  const login = join(folder, ".credentials.json");
  writeFileSync(login, "");
  return login;
}

/** The header that many JWTs share, encoded: it is public, and built here so that no file holds it. */
export const JWT_HEADER: string = encodeJwtPart({ alg: "RS256", typ: "JWT" });

/** A part of a JWT, encoded. */
function encodeJwtPart(part: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(part)).toString("base64url");
}

/** A made-up JWT with these claims; its signature, which is not one, depends on them. */
export function madeUpJwt(claims: Record<string, unknown>): string {
  const payload = encodeJwtPart(claims);
  const signature = createHash("sha512").update(payload).digest("base64url");
  return [JWT_HEADER, payload, signature].join(".");
}

/** A made-up login of ChatGPT: its three tokens, and the text of the file that Codex keeps. */
export type MadeUpLogin = {
  accessToken: string;
  idToken: string;
  refreshToken: string;
  file: string;
};

/** The workspace of the made-up logins, unless a test chooses another one. */
const DEMO_WORKSPACE = "00000000-0000-4000-8000-000000000000";

/**
 * Makes up a login whose tokens all depend on this name; its access token expires then, in seconds.
 * Its file does not name the workspace when it is null.
 */
export function madeUpLogin(
  name: string,
  exp: unknown,
  workspace: string | null = DEMO_WORKSPACE,
): MadeUpLogin {
  const accessToken = madeUpJwt({ sub: `access of ${name}`, exp });
  const idToken = madeUpJwt({ sub: `identity of ${name}`, email: "nobody@example.org" });
  const refreshToken = `rt_${createHash("sha512").update(name).digest("base64url")}`;
  const file = JSON.stringify({
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens: {
      id_token: idToken,
      access_token: accessToken,
      refresh_token: refreshToken,
      account_id: workspace ?? undefined,
    },
    last_refresh: "2026-12-24T00:00:00Z",
  });
  return { accessToken, idToken, refreshToken, file };
}

/** Fewest letters of a token that must never be shown together. */
const HIDDEN_LENGTH = 16;

/** The pieces of these tokens that a text shows although they are long, but for the shared header. */
export function leaksOf(text: string, tokens: readonly string[]): string[] {
  const leaks: string[] = [];
  for (const token of tokens) {
    for (let start = 0; start + HIDDEN_LENGTH <= token.length; start += 1) {
      const piece = token.slice(start, start + HIDDEN_LENGTH);
      const isLeak = text.includes(piece) && !`${JWT_HEADER}.`.includes(piece);
      if (isLeak) {
        leaks.push(piece);
      }
    }
  }
  return leaks;
}

/** This many letters of base64url, always the same, which hold no token. */
export function longText(length: number): string {
  let text = "";
  while (text.length < length) {
    text += createHash("sha512").update(text).digest("base64url");
  }
  return text.slice(0, length);
}

/** The secrets of a Claude Code agent that has them all, and no other. */
export const SECRETS: AgentSecrets = {
  coreToken: "core",
  claudeToken: "claude",
  openaiKey: undefined,
};

/** The secrets of a Codex agent, whose login is a file: its core token only. */
export const CODEX_SECRETS: AgentSecrets = { ...SECRETS, claudeToken: undefined };

/** The default model of the test runners; not the one of SETTINGS, to tell them apart. */
export const DEFAULT_MODEL = "claude-sonnet-5-6";

/** What a runner reports: an event of the contract that the outbox has not numbered yet. */
const TurnReportSchema = TurnEventSchema.omit({ sequence: true });

/** Creates a runner that misses nothing, with the given options replaced; its home lasts one test. */
export function createRunner(overrides: Partial<TurnRunnerOptions> = {}): TestRunner {
  const driver = new FakeDriver();
  const home = temporaryHome();
  const profiles = new ProfileStore(home, subagentFiles, "claude-code");
  const sent: TurnReport[] = [];
  const runner = new TurnRunner({
    driver,
    home,
    profiles,
    attachments: { receive: () => Promise.resolve([]) },
    missing: () => [],
    questionTimeout: 300,
    model: DEFAULT_MODEL,
    send: (event) => {
      // Every event must be one the core accepts, whatever the test is about.
      sent.push(TurnReportSchema.parse(event));
    },
    ...overrides,
  });

  /** The events of one turn among those sent. */
  function eventsOf(turn: TurnStart): AgentEvent[] {
    return sent.filter((message) => message.turnId === turn.turnId).map((message) => message.event);
  }

  return { runner, driver, home, profiles, sent, eventsOf };
}

/** An outbox of the tests, with everything it sent and asked. */
export type TestOutbox = {
  outbox: TurnOutbox;
  /** Every event sent, the repeated ones included. */
  sent: TurnEvent[];
  /** The turns it asked to stop. */
  stopped: string[];
  onGiveUp: Mock<() => void>;
};

/** Creates an outbox that holds no turn, and that the core has not welcomed yet. */
export function createOutbox(): TestOutbox {
  const sent: TurnEvent[] = [];
  const stopped: string[] = [];
  const onGiveUp = vi.fn<() => void>();
  const outbox = new TurnOutbox({
    send: (event) => {
      sent.push(TurnEventSchema.parse(event));
      return true;
    },
    stopTurn: (turnId) => {
      stopped.push(turnId);
    },
    onGiveUp,
  });
  return { outbox, sent, stopped, onGiveUp };
}

/** What a runner reports when this turn gives a piece of text. */
export function sayText(turn: TurnStart, text: string): TurnReport {
  return { type: MessageType.turnEvent, turnId: turn.turnId, event: { kind: "text_delta", text } };
}

/** The numbers of the events of this turn, among those sent. */
export function numbersOf(sent: TurnEvent[], turn: TurnStart): number[] {
  return sent.filter(({ turnId }) => turnId === turn.turnId).map(({ sequence }) => sequence);
}

/** A question with two choices, that a driver may ask. */
export const QUESTION: Question = {
  question: "Which database?",
  header: "Database",
  isMultiple: false,
  options: [
    { label: "Postgres", description: "A server" },
    { label: "SQLite", description: "A file" },
  ],
};

/** Another question, to tell two of them apart. */
export const NEXT_QUESTION: Question = { ...QUESTION, question: "Which port?", header: "Port" };

/** The core gives the user's reply to this question of a turn. */
export function questionAnswer(turn: TurnStart, questionId: string): QuestionAnswer {
  const reply: QuestionAnswer["reply"] = { kind: "choices", choices: [[1]] };
  return { type: MessageType.questionAnswer, turnId: turn.turnId, questionId, reply };
}

/** Makes this fake driver ask QUESTION during its turn, and gives the result to come. */
export function askQuestion(run: FakeRun | undefined): Promise<QuestionResult> {
  if (run?.turn.ask === undefined) {
    throw new Error("this driver cannot ask");
  }
  return run.turn.ask([QUESTION], run.signal);
}

/** A report that keeps the questions asked in this list, and throws when one is closed. */
export function reportOnlyAsked(events: AgentEvent[]): (event: AgentEvent) => void {
  return (event) => {
    if (event.kind === "question_closed") {
      throw new RangeError("secret reason");
    }
    events.push(event);
  };
}

/** The identifier of the last question asked among these events; throws when there is none. */
export function lastQuestionId(events: AgentEvent[]): string {
  const asked = events.findLast((event) => event.kind === "question_asked");
  if (asked === undefined) {
    throw new Error("no question was asked");
  }
  return asked.questionId;
}

/** Lets everything that waits for no delay happen; needs fake timers. */
export async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

/** A made-up token of the agent for the core. */
export const CORE_TOKEN = "made-up-core-Zq7Xw2Vt9Rp4Lm8Kj3Hs6";

/** A made-up token, shaped like those of `claude setup-token`. */
export const CLAUDE_TOKEN = "sk-ant-oat01-made-up-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFGH";

/** The names of the exchanges recorded with the real Claude SDK. */
export type RecordingName = "invalid-token" | "resumed" | "stopped" | "text" | "tool";

/** The messages of a recorded exchange, in order. */
export function readRecording(name: RecordingName): SDKMessage[] {
  const file = new URL(`recordings/${name}.jsonl`, import.meta.url);
  const lines = readFileSync(file, "utf8").trim().split("\n");
  return lines.map((line) => JSON.parse(line) as SDKMessage);
}

/** A message of the Claude SDK reduced to the fields that matter to a test. */
export function claudeMessage(fields: Record<string, unknown>): SDKMessage {
  return { parent_tool_use_id: null, ...fields } as unknown as SDKMessage;
}

/** The start of a streamed answer. */
export const MESSAGE_START: SDKMessage = claudeMessage({
  type: "stream_event",
  event: { type: "message_start", message: { model: "" } },
});

/** The start of an answer streamed by this model; MESSAGE_START names none. */
export function messageStart(model: string, parentToolUseId: string | null = null): SDKMessage {
  const event = { type: "message_start", message: { model } };
  return claudeMessage({ type: "stream_event", event, parent_tool_use_id: parentToolUseId });
}

/** A piece of streamed text. */
export function textDelta(text: string): SDKMessage {
  const event = { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } };
  return claudeMessage({ type: "stream_event", event });
}

/** A whole message of Claude with these blocks, with the given fields replaced. */
export function assistantMessage(
  content: Record<string, unknown>[],
  overrides: Record<string, unknown> = {},
): SDKMessage {
  return claudeMessage({ type: "assistant", message: { content, model: "" }, ...overrides });
}

/** The successful result of a turn, with the given fields replaced. */
export function resultMessage(overrides: Record<string, unknown> = {}): SDKMessage {
  return claudeMessage({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "",
    ...overrides,
  });
}

/** The input of Claude's tool that asks the user. */
export const CLAUDE_QUESTION: Record<string, unknown> = {
  questions: [
    {
      question: "Which database?",
      header: "Database",
      multiSelect: false,
      options: [
        { label: "Postgres", description: "A server" },
        { label: "SQLite", description: "A file" },
      ],
    },
  ],
};

/** What the fake Claude SDK does during a query. */
export type ClaudeScript = {
  messages: SDKMessage[];
  /** Waits for interrupt() or an abort before the message at this position. */
  holdBefore?: number;
  /**
   * Asks CLAUDE_QUESTION when the message at this position is there, but not read yet, as the real
   * SDK may; the answer is awaited before the next message that is not Claude's.
   */
  askBefore?: number;
  /** What interrupt() does; by default it lets the held messages go on. */
  interrupt?: "works" | "hangs" | "rejects";
  /** Thrown after the messages; by default an error result makes the SDK throw, as the real one. */
  thrown?: Error;
  /** The process ends after the messages, although its input is open. */
  endsEarly?: boolean;
  /** The process goes on after its input is closed, until it is aborted. */
  staysAlive?: boolean;
};

/** One call of the fake SDK's query(). */
export type ClaudeCall = {
  options: Options;
  /** What was written to Claude's input. */
  prompts: SDKUserMessage[];
  /** Whether the input is still open. */
  isInputOpen: boolean;
  /** Whether the input was open at the result, as interrupt() needs until then. */
  wasInputOpenAtResult: boolean | undefined;
  interruptCount: number;
  /** What the driver answered to the question; undefined until then. */
  permission: PermissionResult | null | undefined;
  /** Whether the query ended by itself, was closed or was left. */
  hasEnded: boolean;
};

/** The error of the real SDK once aborted. */
const ABORTED_MESSAGE = "Claude Code process aborted by user";

/** A Claude SDK that replays messages and starts no process. */
export class FakeClaudeSdk {
  readonly calls: ClaudeCall[] = [];
  /** The folder given with each session id asked to getSessionInfo(). */
  readonly askedSessions: { id: string; dir: string | undefined }[] = [];
  /** The folder given with each session id asked to deleteSession(). */
  readonly deletedSessions: { id: string; dir: string | undefined }[] = [];
  /** Whether the conversation's session exists. */
  hasSession = false;
  readonly #script: ClaudeScript;

  /** An SDK whose every query follows this script. */
  constructor(script: ClaudeScript) {
    this.#script = script;
  }

  /** The functions the agent uses. */
  get sdk(): ClaudeDriverOptions["sdk"] & ClaudeSessionsSdk {
    return {
      deleteSession: (id, options) => {
        this.deletedSessions.push({ id, dir: options?.dir });
        return Promise.resolve();
      },
      getSessionInfo: (id, options) => {
        this.askedSessions.push({ id, dir: options?.dir });
        let info: SDKSessionInfo | undefined;
        if (this.hasSession) {
          info = { sessionId: id, summary: "", lastModified: 0 };
        }
        return Promise.resolve(info);
      },
      query: ({ prompt, options }) => this.#query(prompt, options ?? {}),
    };
  }

  /** Starts replaying the script. */
  #query(prompt: string | AsyncIterable<SDKUserMessage>, options: Options): Query {
    const script = this.#script;
    const call: ClaudeCall = {
      options,
      prompts: [],
      isInputOpen: true,
      wasInputOpenAtResult: undefined,
      interruptCount: 0,
      permission: undefined,
      hasEnded: false,
    };
    this.calls.push(call);
    const inputEnd = Promise.withResolvers<undefined>();
    const interrupted = Promise.withResolvers<undefined>();
    const aborted = Promise.withResolvers<undefined>();
    const signal = options.abortController?.signal;
    signal?.addEventListener("abort", () => {
      aborted.resolve(undefined);
    });

    /** Reads the input until the driver closes it. */
    async function readInput(): Promise<void> {
      for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
        call.prompts.push(message);
      }
      call.isInputOpen = false;
      inputEnd.resolve(undefined);
    }

    /** Asks the question to the driver, if it can be asked, and keeps its answer. */
    async function askQuestion(): Promise<void> {
      call.permission = await options.canUseTool?.("AskUserQuestion", CLAUDE_QUESTION, {
        signal: new AbortController().signal,
        toolUseID: "tool-1",
        requestId: "request-1",
      });
    }

    /** Gives the messages, then ends as the real SDK does. */
    async function* replay(): AsyncGenerator<SDKMessage> {
      try {
        let thrown = script.thrown;
        let answered: Promise<void> | undefined;
        for (const [index, message] of script.messages.entries()) {
          if (index === script.holdBefore) {
            await Promise.race([interrupted.promise, aborted.promise]);
          }
          if (index === script.askBefore) {
            answered = askQuestion();
          }
          const isFromClaude = message.type === "stream_event" || message.type === "assistant";
          if (!isFromClaude) {
            await answered;
          }
          if (signal?.aborted === true) {
            throw new Error(ABORTED_MESSAGE);
          }
          if (message.type === "result") {
            call.wasInputOpenAtResult = call.isInputOpen;
            if (message.is_error && thrown === undefined) {
              thrown = new Error("Claude Code returned an error result: again");
            }
          }
          yield message;
        }
        if (script.staysAlive === true) {
          await aborted.promise;
        } else if (script.thrown === undefined && script.endsEarly !== true) {
          await Promise.race([inputEnd.promise, aborted.promise]);
        }
        if (signal?.aborted === true) {
          throw new Error(ABORTED_MESSAGE);
        }
        if (thrown !== undefined) {
          throw thrown;
        }
      } finally {
        call.hasEnded = true;
      }
    }

    /** Counts the call, then answers as the script says. */
    async function interrupt(): Promise<undefined> {
      call.interruptCount += 1;
      if (script.interrupt === "rejects") {
        throw new Error("no answer");
      } else if (script.interrupt === "hangs") {
        await aborted.promise;
      } else {
        interrupted.resolve(undefined);
      }
    }

    void readInput();
    return Object.assign(replay(), {
      interrupt,
      close: () => {
        call.hasEnded = true;
      },
    }) as unknown as Query;
  }
}

/** The digest of the content of a file that holds this text. */
export function digestOf(text: string): string {
  return createHash("sha256").update(Buffer.from(text).toString("base64")).digest("hex");
}

/** A file of a profile with this content. */
export function profileFile(
  path: string,
  content: string | Buffer,
  isExecutable = false,
): ProfileFile {
  return { path, content: Buffer.from(content).toString("base64"), isExecutable };
}

/** A configuration as the core sends it, with these skills by name; those listed come without their content. */
export function configurationMessage(
  skills: Record<string, string>,
  known: string[] = [],
): ConfigurationMessage {
  const files = Object.entries(skills).map(([name, text]) => {
    const file: ConfigurationMessage["files"][number] = {
      path: `skills/${name}/SKILL.md`,
      isExecutable: false,
      digest: digestOf(text),
    };
    if (!known.includes(name)) {
      file.content = Buffer.from(text).toString("base64");
    }
    return file;
  });
  return {
    type: MessageType.configuration,
    id: digestOf(JSON.stringify(skills)),
    settings: { effort: "high" },
    subagents: [],
    files,
  };
}

/** A sub-agent that says only what it must, with the given fields replaced. */
export function subagentOf(overrides: Partial<Subagent> = {}): Subagent {
  return {
    name: "reviewer",
    description: "Reviews",
    instructions: "You review.\n",
    ...overrides,
  };
}

/** The settings of a profile that says only what it must. */
export const SETTINGS: AgentSettings = {
  effort: "high",
};

/** A client on two streams in memory, and the side of Codex. */
export type ConnectedClient = {
  client: CodexClient;
  /** What Codex writes: the test gives it whole lines, or pieces of them. */
  output: PassThrough;
  /** What Codex reads; ending it is what CodexProcess.close() does. */
  input: PassThrough;
  /** Every message that Codex got so far, in order. */
  received(): unknown[];
  /** How many times the client said that a line was too long. */
  overflowCount(): number;
};

/** Connects a client to streams in memory, where nobody answers but the test. */
export function connectCodexClient(): ConnectedClient {
  const input = new PassThrough();
  const output = new PassThrough();
  let written = "";
  let overflows = 0;
  input.setEncoding("utf8");
  input.on("data", (chunk: string) => {
    written += chunk;
  });
  const client = new CodexClient({
    input,
    output,
    onLineTooLong: () => {
      overflows += 1;
    },
  });
  return {
    client,
    input,
    output,
    received: () => readJsonLines(written),
    overflowCount: () => overflows,
  };
}

/** The messages of a text that holds one JSON object per line. */
function readJsonLines(text: string): unknown[] {
  const lines = text.split("\n").filter((line) => line !== "");
  return lines.map((line) => JSON.parse(line) as unknown);
}

/** Lets the streams in memory deliver what was written; the timers may be fake. */
export async function flushStreams(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

/** What the Node program that stands for Codex says of itself, to the request "inspect". */
export type InspectedCodex = {
  arguments: string[];
  environment: Record<string, string>;
  folder: string;
  processId: number;
  /** The process of its own group that it started, as the launcher of Codex may. */
  childId: number;
  /** The methods and parameters it received, in order. */
  received: { method: string; params?: unknown }[];
};

/** How the program behaves where the real Codex may differ. */
export type CodexProgramOptions = {
  /** It goes on after the end of its input. */
  ignoresInputEnd?: boolean;
  /** Its child has a group of its own, as a command that Codex leaves behind. */
  childLeavesGroup?: boolean;
  /** What it does in place of answering "initialize". */
  initialize?: "refuses" | "ends" | "hangs";
};

/** Writes a Node program that speaks like `codex app-server`, and gives its path; it lasts one test. */
export function writeCodexProgram(options: CodexProgramOptions = {}): string {
  const path = join(temporaryHome(), "codex.mjs");
  // Its child keeps the output open, and would outlive it alone.
  const source = `
    import { spawn } from "node:child_process";
    import { writeFileSync } from "node:fs";
    import { createInterface } from "node:readline";
    const options = ${JSON.stringify(options)};
    const keepAlive = "setInterval(() => {}, 1000)";
    const child = spawn(process.execPath, ["--eval", keepAlive], {
      detached: options.childLeavesGroup === true, stdio: ["ignore", "inherit", "ignore"],
    });
    const received = [];
    const answer = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
    console.error("secret words");
    createInterface({ input: process.stdin }).on("line", (line) => {
      const { id, method, params } = JSON.parse(line);
      if (method === "inspect") {
        answer({ id, result: {
          arguments: process.argv.slice(2), environment: process.env, folder: process.cwd(),
          processId: process.pid, childId: child.pid, received,
        } });
      } else if (method === "end") {
        process.stdout.write(JSON.stringify({ id, result: "last words" }), () => process.exit(3));
      } else if (method === "flood") {
        const piece = "a".repeat(1024 * 1024);
        for (let count = 0; count < 40; count += 1) { process.stdout.write(piece); }
      } else if (method === "initialize" && options.initialize === "refuses") {
        answer({ id, error: { code: -32600, message: "not today" } });
      } else if (method === "initialize" && options.initialize === "ends") {
        process.exit(1);
      } else if (method === "initialize" && options.initialize === "hangs") {
        writeFileSync("process-id", String(process.pid));
      } else {
        received.push({ method, params });
        if (method === "initialize") { answer({ id, result: {} }); }
      }
    }).on("close", () => {
      if (options.ignoresInputEnd) { setInterval(() => {}, 1000); } else { process.exit(0); }
    });
  `;
  writeFileSync(path, source);
  return path;
}

/** A folder that is not there, in place of the settings that the machine of the test may have. */
export const NO_MACHINE_FOLDER = "/nonexistent/codex";

/** Starts this program in place of Codex, in a new home; it is closed at the end of the test. */
export async function startCodexProgram(
  options: CodexProgramOptions = {},
): Promise<{ codex: CodexProcess; inspected: InspectedCodex }> {
  const startCodex = createStartCodex({
    environment: process.env,
    machineFolder: NO_MACHINE_FOLDER,
    program: writeCodexProgram(options),
  });
  const codex = await startCodex(temporaryHome());
  const inspected = (await codex.client.request("inspect", {})) as InspectedCodex;
  onTestFinished(async () => {
    for (const processId of [inspected.processId, inspected.childId]) {
      if (isRunning(processId)) {
        process.kill(processId, "SIGKILL");
      }
    }
    await codex.ended;
  });
  return { codex, inspected };
}

/** Tells whether a process of this id is still there. */
export function isRunning(processId: number): boolean {
  let isThere = true;
  try {
    process.kill(processId, 0);
  } catch {
    isThere = false;
  }
  return isThere;
}

/** A message of Codex or of its client: which fields it has tells what it is. */
type CodexMessage = {
  id?: string | number;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
};

/** One line of a transcript of the prototype; "sent" is what the client wrote. */
export type TranscriptEntry = { direction: "sent" | "received"; message: CodexMessage };

/** The messages of a transcript of the prototype, in order. */
export function readTranscript(file: URL): TranscriptEntry[] {
  return readJsonLines(readFileSync(file, "utf8")) as TranscriptEntry[];
}

/** What gives the result of a request: a value, a promise that the test resolves, or a thrown error. */
export type FakeAnswer = (params: unknown) => unknown;

/** A request that the fake Codex received. */
export type FakeRequest = { method: string; params: unknown };

/** One start of the fake Codex. */
export type FakeStart = {
  home: string;
  /** What this process received, without "initialize". */
  requests: FakeRequest[];
  /** Whether close() was called, or something else closed its input. */
  wasClosed(): boolean;
  isRunning(): boolean;
};

/** A Codex in memory, and what the test does with it. */
export type FakeAppServer = {
  startCodex: StartCodex;
  /** Every start, in order, even one that failed. */
  starts: FakeStart[];
  /** The requests of every start, in the order received, without "initialize". */
  requests: FakeRequest[];
  /** Chooses the answer of a method from now on; a CodexRequestError thrown keeps its code. */
  answer(method: string, answer: FakeAnswer): void;
  /** Answers from this transcript first, as long as it has the method asked. */
  replay(transcript: TranscriptEntry[]): void;
  /** Sends a notification from the process that runs; throws when there is none. */
  notify(method: string, params: unknown): void;
  /** Lets the test say itself that the next turns start, with a notification. */
  holdTurnStarts(): void;
  /** Ends the process that runs, as if it died; throws when there is none. */
  end(): void;
};

/** How long after its answer to "turn/start" the fake Codex starts the turn, as the real one does. */
export const TURN_START_DELAY_MS = 3;

/** How Codex refuses to interrupt a turn that has not started, or that is over. */
export const NO_ACTIVE_TURN = { code: -32_600, message: "no active turn to interrupt" };

/** How Codex refuses a text for a turn that is over, and for another turn than the active one. */
export const NO_TURN_TO_STEER = "no active turn to steer";
const WRONG_TURN_TO_STEER = "expected active turn id";

/** What the fake Codex reads of the messages that start, steer, interrupt and end a turn. */
type TurnFields =
  { threadId?: string; expectedTurnId?: string; turn?: { id?: string } } | null | undefined;

/** The request that every start sends first, answered by default. */
const INITIALIZE_METHOD = "initialize";

/** The error code of a request that the test does not answer, or whose answer is another error. */
const FAKE_ERROR_CODE = -32_603;

/**
 * A Codex in memory, behind the real client. A method without an answer is refused by its name, so
 * that a test never waits for it; an answer that never comes is a promise that never resolves. As the
 * real one, it starts a turn a little after its answer, refuses to interrupt it before, and to steer
 * another turn or one that is over.
 */
export function fakeAppServer(answers: Record<string, FakeAnswer> = {}): FakeAppServer {
  const chosenAnswers = new Map<string, FakeAnswer>([
    [INITIALIZE_METHOD, () => ({})],
    ["turn/steer", (params) => ({ turnId: (params as TurnFields)?.expectedTurnId })],
  ]);
  for (const [method, answer] of Object.entries(answers)) {
    chosenAnswers.set(method, answer);
  }
  const starts: FakeStart[] = [];
  const requests: FakeRequest[] = [];
  let transcript: TranscriptEntry[] = [];
  /** The real id of each request of the transcript that the running process received. */
  let realIds = new Map<string | number, string | number>();
  /** The output of the process that runs. */
  let running: PassThrough | undefined;
  /** The threads whose turn has started and has not ended. */
  const activeThreads = new Set<string>();
  /** The turn that takes a text in each thread: from the answer to its start until its end. */
  const steerableTurns = new Map<string, string>();
  /** The turns answered that start soon, by thread. */
  const comingStarts = new Map<string, NodeJS.Timeout>();
  let areStartsHeld = false;

  /** Keeps which threads have an active turn, from what the process says. */
  function noteTurn({ method, params }: CodexMessage): void {
    const fields = params as TurnFields;
    const threadId = fields?.threadId ?? "";
    const isStart = method === "turn/started";
    const isEnd = method === "turn/completed";
    if (isStart) {
      activeThreads.add(threadId);
      steerableTurns.set(threadId, fields?.turn?.id ?? "");
    } else if (isEnd) {
      activeThreads.delete(threadId);
      steerableTurns.delete(threadId);
    }
    if (isStart || isEnd) {
      clearTimeout(comingStarts.get(threadId));
      comingStarts.delete(threadId);
    }
  }

  /** Refuses, as Codex does, a text for a turn that is not the active one of its thread. */
  function refuseWrongSteer(method: string, params: unknown): void {
    const fields = params as TurnFields;
    const active = steerableTurns.get(fields?.threadId ?? "");
    const expected = fields?.expectedTurnId ?? "";
    if (active === undefined) {
      throw new CodexRequestError(method, NO_ACTIVE_TURN.code, NO_TURN_TO_STEER);
    }
    if (active !== expected) {
      const message = `${WRONG_TURN_TO_STEER} \`${expected}\` but found \`${active}\``;
      throw new CodexRequestError(method, NO_ACTIVE_TURN.code, message);
    }
  }

  /** Lets the turn of this answer take texts at once, before it starts. */
  function noteAnswer(params: unknown, result: unknown): void {
    const threadId = (params as TurnFields)?.threadId;
    const turnId = (result as TurnFields)?.turn?.id;
    if (threadId !== undefined && turnId !== undefined) {
      steerableTurns.set(threadId, turnId);
    }
  }

  /** Starts the turn of this answer after the delay, unless the test does it or it is over by then. */
  function startSoon(output: PassThrough, params: unknown, result: unknown): void {
    const threadId = (params as TurnFields)?.threadId;
    const turn = (result as TurnFields)?.turn;
    const isToStart = !areStartsHeld && threadId !== undefined && turn?.id !== undefined;
    if (isToStart && !activeThreads.has(threadId)) {
      const timer = setTimeout(() => {
        write(output, { method: "turn/started", params: { threadId, turn } });
      }, TURN_START_DELAY_MS);
      comingStarts.set(threadId, timer);
    }
  }

  /** Writes a message of this process, unless it has ended. */
  function write(output: PassThrough, message: CodexMessage): void {
    if (output.writable) {
      noteTurn(message);
      output.write(`${JSON.stringify(message)}\n`);
    }
  }

  /** Answers a request as the test chose. */
  async function answerRequest(
    output: PassThrough,
    id: string | number,
    { method, params }: FakeRequest,
  ): Promise<void> {
    const answer = chosenAnswers.get(method);
    let reply: CodexMessage;
    try {
      if (answer === undefined) {
        throw new Error(`the test gives no answer to ${method}`);
      }
      const threadId = (params as TurnFields)?.threadId ?? "";
      if (method === "turn/interrupt" && !activeThreads.has(threadId)) {
        throw new CodexRequestError(method, NO_ACTIVE_TURN.code, NO_ACTIVE_TURN.message);
      }
      if (method === "turn/steer") {
        refuseWrongSteer(method, params);
      }
      reply = { id, result: (await answer(params)) ?? null };
    } catch (error: unknown) {
      let code = FAKE_ERROR_CODE;
      if (error instanceof CodexRequestError) {
        code = error.code;
      }
      reply = { id, error: { code, message: error instanceof Error ? error.message : "failed" } };
    }
    write(output, reply);
    if (method === "turn/start") {
      noteAnswer(params, reply.result);
      startSoon(output, params, reply.result);
    }
  }

  /**
   * Gives what follows this request in the transcript, until the next request; false when the
   * transcript has no such request left. Those before it that never came are passed over.
   */
  function replayRequest(output: PassThrough, id: string | number, method: string): boolean {
    const position = transcript.findIndex(
      ({ direction, message }) =>
        direction === "sent" && message.id !== undefined && message.method === method,
    );
    const isFound = position !== -1;
    if (isFound) {
      const transcriptId = transcript[position]?.message.id;
      if (transcriptId !== undefined) {
        realIds.set(transcriptId, id);
      }
      const next = transcript.findIndex(
        ({ direction, message }, index) =>
          index > position &&
          direction === "sent" &&
          message.id !== undefined &&
          message.method !== undefined,
      );
      const end = next === -1 ? transcript.length : next;
      for (const { direction, message } of transcript.slice(0, end)) {
        const isAnswer = message.method === undefined;
        const realId = realIds.get(message.id ?? "");
        if (direction === "received" && !isAnswer) {
          write(output, message);
        } else if (direction === "received" && realId !== undefined) {
          write(output, { ...message, id: realId });
        }
      }
      transcript = transcript.slice(end);
    }
    return isFound;
  }

  /** Records a request, then answers it; what is not a request is ignored. */
  function receive(output: PassThrough, start: FakeStart, message: CodexMessage): void {
    const { id, method, params } = message;
    if (id !== undefined && method !== undefined) {
      const request: FakeRequest = { method, params };
      let isReplayed = false;
      if (method !== INITIALIZE_METHOD) {
        start.requests.push(request);
        requests.push(request);
        isReplayed = replayRequest(output, id, method);
      }
      if (!isReplayed) {
        void answerRequest(output, id, request);
      }
    }
  }

  /** Starts a process in memory, and initializes it as the real one; the signal closes it meanwhile. */
  async function startCodex(home: string, signal?: AbortSignal): Promise<CodexProcess> {
    const input = new PassThrough();
    const output = new PassThrough();
    const ending = Promise.withResolvers<undefined>();
    const start: FakeStart = {
      home,
      requests: [],
      wasClosed: () => input.writableEnded,
      isRunning: () => output.writable,
    };
    starts.push(start);
    running = output;
    activeThreads.clear();
    steerableTurns.clear();
    realIds = new Map();
    let unfinishedLine = "";
    input.setEncoding("utf8");
    input.on("data", (chunk: string) => {
      const lines = `${unfinishedLine}${chunk}`.split("\n");
      unfinishedLine = lines.pop() ?? "";
      for (const line of lines) {
        receive(output, start, JSON.parse(line) as CodexMessage);
      }
    });
    input.on("end", () => {
      output.end();
    });
    const client = new CodexClient({
      input,
      output,
      onLineTooLong: () => {
        output.destroy();
      },
    });
    output.on("close", () => {
      ending.resolve(undefined);
    });

    /** Closes the input, unless the process has ended, then waits for the end. */
    async function close(): Promise<void> {
      if (output.writable) {
        input.end();
      }
      await ending.promise;
    }

    signal?.addEventListener("abort", () => void close());
    try {
      await client.request(INITIALIZE_METHOD, {});
    } catch (error: unknown) {
      await close();
      throw error;
    }
    client.notify("initialized");
    return { client, ended: ending.promise, close };
  }

  /** The output of the process that runs; throws when there is none. */
  function runningOutput(): PassThrough {
    if (running?.writable !== true) {
      throw new Error("no Codex runs");
    }
    return running;
  }

  return {
    startCodex,
    starts,
    requests,
    answer: (method, answer) => {
      chosenAnswers.set(method, answer);
    },
    replay: (entries) => {
      const initialize = entries.find(({ message }) => message.method === INITIALIZE_METHOD);
      const initializeId = initialize?.message.id;
      // Every start is initialized by itself: only what follows is replayed.
      transcript = entries.filter(({ message }) => {
        const isAnswer = message.method === undefined && message.id === initializeId;
        return message.method !== INITIALIZE_METHOD && !isAnswer;
      });
    },
    holdTurnStarts: () => {
      areStartsHeld = true;
    },
    notify: (method, params) => {
      write(runningOutput(), { method, params });
    },
    end: () => {
      runningOutput().end();
    },
  };
}

/** Keeps the log lines of the test instead of printing them, and gives those written so far. */
export function spyOnLogs(): () => string[] {
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  return () => output.mock.calls.map(([line]) => String(line));
}

/** How long the access token of a test lives by default: no renewal is near. */
const LONG_LIFE_MS = 10 * 24 * 3_600_000;

/** What the bench of a session may do differently. */
export type SessionBenchOptions = {
  /** No login on the disk at first. */
  hasNoLogin?: boolean;
  /** How long the access token of the first login still lives. */
  lifeMs?: number;
  /** Answers of Codex that replace those of an account that works. */
  answers?: Record<string, FakeAnswer>;
  /** Changes how Codex starts. */
  wrapStart?: (startCodex: StartCodex) => StartCodex;
  /** Receives the readings of the quotas; they are sent, by default. */
  onQuota?: CodexSessionOptions["onQuota"];
};

/** A session on a made-up login and a Codex in memory; needs fake timers. */
export type SessionBench = {
  home: string;
  codex: FakeAppServer;
  lock: DiskLock;
  session: CodexSession;
  /** The log lines written so far. */
  lines(): string[];
  /** Puts a login of this name on the disk, whose access token lives this long; see madeUpLogin. */
  writeLogin(name: string, lifeMs?: number, workspace?: string | null): MadeUpLogin;
  /** How many renewals Codex was asked for. */
  renewalCount(): number;
};

/** What Codex answers when the login is the one wanted. */
export const CHATGPT_ACCOUNT = { account: { type: "chatgpt", email: "nobody@example.org" } };

/** What Codex answers about the quotas of an account, 7% of five hours and 11% of a week, without reset times. */
export function codexQuotas(): unknown {
  const primary = { usedPercent: 7, windowDurationMins: 300, resetsAt: null };
  const secondary = { usedPercent: 11, windowDurationMins: 10_080, resetsAt: null };
  return { rateLimits: { primary, secondary }, rateLimitsByLimitId: null };
}

/** Prepares a session that is not started; Codex confirms the account, and has no model, by default. */
export function benchSession(options: SessionBenchOptions = {}): SessionBench {
  const home = temporaryHome();
  const lines = spyOnLogs();
  const codex = fakeAppServer({
    "account/read": () => CHATGPT_ACCOUNT,
    "model/list": () => ({ data: [], nextCursor: null }),
    "account/rateLimits/read": codexQuotas,
    ...options.answers,
  });
  /** Replaces the login of the disk. */
  function writeLogin(name: string, lifeMs = LONG_LIFE_MS, workspace?: string | null): MadeUpLogin {
    const login = madeUpLogin(name, (Date.now() + lifeMs) / 1000, workspace);
    writeCodexLogin(home, login.file);
    return login;
  }
  if (options.hasNoLogin !== true) {
    writeLogin("first", options.lifeMs);
  }
  const lock = lockOn(home);
  let { startCodex } = codex;
  if (options.wrapStart !== undefined) {
    startCodex = options.wrapStart(startCodex);
  }
  const onQuota = options.onQuota ?? ((): boolean => true);
  const session = new CodexSession({ home, lock, startCodex, onQuota });
  return {
    home,
    codex,
    lock,
    session,
    lines,
    writeLogin,
    renewalCount: () =>
      codex.requests.filter(({ params }) => JSON.stringify(params) === '{"refreshToken":true}')
        .length,
  };
}

/** What became of a promise so far; empty while it is pending. */
export type Outcome<Value> = { value?: Value; error?: string };

/** Follows a promise without waiting for it. */
export function outcomeOf<Value>(promise: Promise<Value>): Outcome<Value> {
  const outcome: Outcome<Value> = {};
  promise.then(
    (value) => {
      outcome.value = value;
    },
    (error: unknown) => {
      outcome.error = error instanceof Error ? error.message : String(error);
    },
  );
  return outcome;
}

/** Enters a turn that nobody stops. */
export function enterTurn(session: CodexSession): Outcome<CodexPass> {
  return outcomeOf(session.enter(new AbortController().signal));
}

/** The names of the exchanges recorded with the real Codex, by the prototype. */
export type CodexRecordingName =
  "renewal-expired-session" | "turns-full-turn" | "turns-interruption" | "turns-parallel-threads";

/** The messages of an exchange recorded with the real Codex, in order. */
export function readCodexRecording(name: CodexRecordingName): TranscriptEntry[] {
  return readTranscript(new URL(`recordings/codex/${name}.jsonl`, import.meta.url));
}

/** A turn of Codex, in the tests that make its notifications up. */
export const CODEX_TURN: FollowedTurn = {
  threadId: "thread-1",
  turnId: "turn-1",
  model: "gpt-6.3-astra",
};

/** What reads the notifications of CODEX_TURN, once it has begun; its steps may have a limit. */
export function followedEvents(tokens: readonly string[] = [], maxTurns?: number): CodexEvents {
  const events = new CodexEvents(() => tokens, maxTurns);
  events.begin(CODEX_TURN);
  return events;
}

/** The parameters of a notification of CODEX_TURN, with these fields. */
export function codexParams(fields: Record<string, unknown> = {}): Record<string, unknown> {
  const { threadId, turnId } = CODEX_TURN;
  return { threadId, turnId, ...fields };
}

/** The parameters of an item by which a thread names a sub-agent: to start it, by default. */
export function codexNaming(
  threadId: string,
  agentThreadId: string,
  agentPath: string,
  kind = "started",
): Record<string, unknown> {
  const item = { type: "subAgentActivity", id: `item-${agentThreadId}`, kind, agentThreadId };
  return { threadId, turnId: CODEX_TURN.turnId, item: { ...item, agentPath } };
}

/** The parameters of the start or the end of a turn of any thread, with this status. */
export function codexTurnOf(
  threadId: string,
  turnId: string,
  status = "inProgress",
): Record<string, unknown> {
  return { threadId, turn: { id: turnId, status, error: null, items: [] } };
}

/** The parameters of a piece of this message of the agent, in CODEX_TURN. */
export function codexDelta(itemId: string, delta: string): Record<string, unknown> {
  return codexParams({ itemId, delta });
}

/** The parameters of the usage that ends a step of CODEX_TURN, with the tokens of its thread so far. */
export function codexUsage(totalTokens: number): Record<string, unknown> {
  return codexParams({ tokenUsage: { total: { totalTokens } } });
}

/** The parameters of an `error` of CODEX_TURN, after which Codex tries again or not. */
export function codexError(willRetry: boolean): Record<string, unknown> {
  return codexParams({ willRetry, error: { message: "reconnecting", codexErrorInfo: "other" } });
}

/** The parameters of a complete message of Codex that asks one question, with these choices. */
export function codexQuestion(
  id: string,
  title: string,
  options: string[] | null = ["red", "blue"],
): Record<string, unknown> {
  const text = [title, ...(options ?? []).map((option) => `- ${option}`)].join("\n");
  const questions = [{ title, options }];
  return codexParams({ item: { type: "agentMessage", id, text, questions } });
}

/** The parameters of the end of CODEX_TURN, with this status and maybe its error. */
export function codexEnd(status: string, error: unknown = null): Record<string, unknown> {
  const { threadId, turnId } = CODEX_TURN;
  return { threadId, turn: { id: turnId, status, error, items: [] } };
}

/** A Codex driver on a session in memory that has started, and what the test does with it. */
export type CodexDriverBench = SessionBench & {
  driver: CodexDriver;
  /** Another driver on the same disk and session, as after a restart of the agent. */
  restart(): CodexDriver;
  /** The methods that the driver asked Codex for, in order. */
  methods(): string[];
  /** The parameters of each request of this method, in order. */
  paramsOf(method: string): Record<string, unknown>[];
  /** Tells whether every turn gave its pass back: only then does a new login restart Codex. */
  isFree(): Promise<boolean>;
};

/** The requests of the session and those for the skills, which most tests of the driver leave out. */
const SETUP_METHODS = [
  "account/read",
  "account/rateLimits/read",
  "model/list",
  "skills/extraRoots/set",
  "skills/list",
];

/** Longer than the time between two looks at the login. */
const LOGIN_LOOK_MS = 31_000;

/**
 * Prepares a Codex driver; needs fake timers. By default, the threads are named "thread-1", "thread-2"
 * and so on, their turns "turn-1", and an interruption ends the turn at once.
 */
export async function benchCodexDriver(
  options: SessionBenchOptions = {},
): Promise<CodexDriverBench> {
  let threadCount = 0;
  const { model } = CODEX_TURN;
  const bench = benchSession({
    ...options,
    answers: {
      "skills/extraRoots/set": () => ({}),
      "skills/list": () => ({ data: [{ skills: [], errors: [] }] }),
      "thread/start": () => {
        threadCount += 1;
        return { thread: { id: `thread-${threadCount}` }, model };
      },
      "thread/resume": (params) => ({
        thread: { id: (params as { threadId: string }).threadId },
        model,
      }),
      "thread/unsubscribe": () => ({ status: "notLoaded" }),
      "thread/inject_items": () => ({}),
      "turn/start": () => ({ turn: { id: "turn-1" } }),
      "turn/interrupt": (params) => {
        const { threadId, turnId } = params as { threadId: string; turnId: string };
        const turn = { id: turnId, status: "interrupted", error: null, items: [] };
        bench.codex.notify("turn/completed", { threadId, turn });
        return {};
      },
      "thread/backgroundTerminals/clean": () => ({}),
      ...options.answers,
    },
  });
  bench.session.start();
  await settle();

  /** A driver on this session. */
  function createDriver(): CodexDriver {
    return new CodexDriver({
      session: bench.session,
      home: bench.home,
      otherTokens: [CORE_TOKEN],
    });
  }

  /** The requests of the driver, in order. */
  function requests(): FakeRequest[] {
    return bench.codex.requests.filter(({ method }) => !SETUP_METHODS.includes(method));
  }

  /** Writes a new login, then looks whether Codex restarted for it. */
  async function isFree(): Promise<boolean> {
    const startCount = bench.codex.starts.length;
    bench.writeLogin("to see whether a turn is left");
    await vi.advanceTimersByTimeAsync(LOGIN_LOOK_MS);
    return bench.codex.starts.length > startCount;
  }

  return {
    ...bench,
    driver: createDriver(),
    restart: createDriver,
    methods: () => requests().map(({ method }) => method),
    paramsOf: (method) =>
      requests()
        .filter((request) => request.method === method)
        .map((request) => request.params as Record<string, unknown>),
    isFree,
  };
}

/** A turn of a driver, and what it gave so far. */
export type CollectedTurn = {
  events: AgentEvent[];
  controller: AbortController;
  /** Whether the driver's iteration has ended. */
  isOver(): boolean;
};

/** Runs a turn and collects its events; a driver that throws fails the test. */
export function collectTurn(driver: AgentDriver, turn: DriverTurn): CollectedTurn {
  const controller = new AbortController();
  const events: AgentEvent[] = [];
  let isOver = false;

  /** Reads the turn until its end. */
  async function collect(): Promise<void> {
    for await (const event of driver.runTurn(turn, controller.signal)) {
      events.push(event);
    }
    isOver = true;
  }

  void collect();
  return { events, controller, isOver: () => isOver };
}

/** A turn of the demo conversation in a new folder, with the given fields replaced. */
export function codexDriverTurn(overrides: Partial<DriverTurn> = {}): DriverTurn {
  return {
    conversationId: FIRST.conversationId,
    text: "Hello",
    model: CODEX_TURN.model,
    hasHistory: false,
    folder: temporaryHome(),
    ...overrides,
  };
}

/** An image of a message on the agent's disk, small enough for the model, with these fields replaced. */
export function receivedImage(overrides: Partial<ReceivedAttachment> = {}): ReceivedAttachment {
  return {
    path: "/files/one.png",
    mediaType: "image/png",
    size: 1024,
    width: 800,
    height: 600,
    ...overrides,
  };
}

/** A file of a message on the agent's disk that is no image, with these fields replaced. */
export function receivedFile(overrides: Partial<ReceivedAttachment> = {}): ReceivedAttachment {
  return {
    path: "/files/one.log",
    mediaType: "application/octet-stream",
    size: 1024,
    ...overrides,
  };
}

/** A turn that has entered the session of a driver's bench, without the driver. */
export type RunningTurnBench = CodexDriverBench & {
  running: RunningTurn;
  queue: EventQueue;
  /** Aborted to stop the turn. */
  stop: AbortController;
};

/** Prepares a turn that Codex knows nothing of; needs fake timers. */
export async function benchRunningTurn(
  options: SessionBenchOptions = {},
): Promise<RunningTurnBench> {
  const bench = await benchCodexDriver(options);
  const { session } = bench;
  const stop = new AbortController();
  const queue = new EventQueue();
  const pass = await session.enter(stop.signal);
  const events = new CodexEvents(() => session.tokens());
  const running = new RunningTurn(codexDriverTurn(), session, pass, events, stop.signal, queue);
  return { ...bench, running, queue, stop };
}

/** Collects what a queue gives from now on; its list grows as the events come. */
export function readQueue(queue: EventQueue): { events: AgentEvent[]; hasEnded(): boolean } {
  const events: AgentEvent[] = [];
  let hasEnded = false;

  /** Reads the queue until its end. */
  async function collect(): Promise<void> {
    for await (const event of queue.read()) {
      events.push(event);
    }
    hasEnded = true;
  }

  void collect();
  return { events, hasEnded: () => hasEnded };
}

/** The questions of a turn of Codex on a real desk, whose cards wait 30 s. */
export type TurnQuestionsBench = {
  questions: CodexTurnQuestions;
  /** Shows a question to its end, and gives the texts shown. */
  show(question: CodexQuestion): AgentEvent[];
  desk: QuestionDesk;
  /** What the desk reported. */
  reported: AgentEvent[];
  /** What was given apart from the results of show(). */
  given: AgentEvent[];
  /** The texts that Codex was given. */
  steered: string[];
  stop: AbortController;
  /** Says that Codex does not run the turn any more. */
  endTurn(): void;
  /** Makes Codex refuse the next texts, with words that no log may hold. */
  refuseSteers(): void;
  /** Lets the test say what Codex does with the next texts. */
  holdSteers(): PromiseWithResolvers<undefined>;
};

/** Prepares the questions of a turn; the agent may never ask, or the contract may refuse its cards. */
export function benchTurnQuestions(
  options: { isAsking?: boolean; isReportRefused?: boolean } = {},
): TurnQuestionsBench {
  const { isAsking = true, isReportRefused = false } = options;
  const reported: AgentEvent[] = [];
  const given: AgentEvent[] = [];
  const steered: string[] = [];
  const stop = new AbortController();
  let isRunning = true;
  let verdict: Promise<undefined> = Promise.resolve(undefined);
  const desk = new QuestionDesk(30, (event) => {
    if (isReportRefused) {
      throw new TypeError("private words");
    }
    reported.push(event);
  });
  let ask: DriverTurn["ask"];
  if (isAsking) {
    ask = (asked, signal, deliver) => desk.ask(asked, signal, deliver);
  }
  const questions = new CodexTurnQuestions({
    ask,
    steer: async (text) => {
      steered.push(text);
      await verdict;
    },
    give: (events) => {
      given.push(...events);
    },
    stop: stop.signal,
    isRunning: () => isRunning,
  });
  return {
    questions,
    show: (question) => [...questions.show(question)],
    desk,
    reported,
    given,
    steered,
    stop,
    endTurn: () => {
      isRunning = false;
    },
    refuseSteers: () => {
      verdict = Promise.reject(new Error("private words"));
      verdict.catch(() => {});
    },
    holdSteers: () => {
      const held = Promise.withResolvers<undefined>();
      verdict = held.promise;
      return held;
    },
  };
}

/** A question of Codex between red and blue, ready to be shown. */
export function codexCard(title: string): CodexQuestion {
  const item = { text: title, questions: [{ title, options: ["red", "blue"] }] };
  const text: AgentEvent[] = [{ kind: "text_delta", text: title }];
  return { kind: CODEX_QUESTION, item, questions: readQuestions(item), isWhole: true, text };
}

/** A shutdown of an agent whose parts only note that they were stopped, in order. */
export type ShutdownBench = {
  shutdown: Shutdown;
  /** What was stopped so far, in order. */
  steps: string[];
  /** The exit codes given so far: the real process would end at the first one. */
  exitCodes: number[];
  /** The log lines written so far. */
  lines(): string[];
};

/** Prepares a shutdown, a Codex included, with the given parts replaced; needs fake timers. */
export function benchShutdown(overrides: Partial<ShutdownOptions> = {}): ShutdownBench {
  const lines = spyOnLogs();
  const steps: string[] = [];
  const exitCodes: number[] = [];

  /** Notes a step that ends at once. */
  function note(step: string): Promise<void> {
    steps.push(step);
    return Promise.resolve();
  }

  const shutdown = new Shutdown({
    stopChecks: () => {
      steps.push("checks");
    },
    connection: {
      stop: () => {
        steps.push("connection");
      },
    },
    runner: { stopAll: () => note("turns") },
    driver: { close: () => note("driver") },
    session: {
      prepareClose: () => {
        steps.push("start");
      },
      close: () => note("codex"),
    },
    closeApi: () => note("api"),
    exit: (code) => {
      exitCodes.push(code);
    },
    ...overrides,
  });
  return { shutdown, steps, exitCodes, lines };
}

/** The steps of a whole shutdown, in order. */
export const SHUTDOWN_STEPS = ["checks", "connection", "start", "turns", "driver", "codex", "api"];

/** Runs the ordinary Git in this folder, with a made-up author, and gives what it writes. */
export function gitIn(folder: string, ...args: string[]): string {
  const settings = ["user.name=Test", "user.email=test@example.com", "commit.gpgsign=false"];
  const options = settings.flatMap((setting) => ["-c", setting]);
  const environment = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  // Its warnings are not wanted in the output of the tests.
  const stdio: StdioOptions = ["ignore", "pipe", "ignore"];
  return execFileSync("git", [...options, ...args], {
    cwd: folder,
    env: environment,
    stdio,
  }).toString();
}

/** Writes these files, by path, in this folder, which is created if needed. */
export function writeFiles(folder: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
}

/** Creates a repository on the branch main, whose only commit holds these files. */
export function createRepository(folder: string, files: Record<string, string>): void {
  mkdirSync(folder, { recursive: true });
  gitIn(folder, "init", "--quiet", "--initial-branch=main");
  writeFiles(folder, files);
  gitIn(folder, "add", "--all");
  gitIn(folder, "commit", "--quiet", "--allow-empty", "--message=First");
}

/** The conversation that the tests of the changes read. */
export const CHANGES_CONVERSATION = "0b8f7c52-6d0e-4b53-9d3e-1f1f5a3c0009";

/** A reader of the changes of one conversation, the folder of this one, and its two questions. */
export type ReaderUnderTest = {
  reader: ChangesReader;
  folder: string;
  list(): Promise<ChangesResult>;
  diff(path: string, repository?: string): Promise<ChangesResult>;
};

/** Builds the reader of an agent that hides these tokens, and creates the conversation's folder. */
export function changesReaderOf(options: Partial<ChangesReaderOptions> = {}): ReaderUnderTest {
  const home = temporaryHome();
  const folder = join(home, "sessions", CHANGES_CONVERSATION);
  mkdirSync(folder, { recursive: true });
  const reader = new ChangesReader({ home, tokens: () => [], ...options });

  /** Asks this, and gives the result once checked against the contract. */
  async function ask(file: ChangedFileName | undefined): Promise<ChangesResult> {
    const request: ChangesRequest = {
      type: "changes_request",
      requestId: randomUUID(),
      conversationId: CHANGES_CONVERSATION,
    };
    if (file !== undefined) {
      request.file = file;
    }
    const answer = ChangesAnswerSchema.parse(await reader.answer(request));
    expect(answer.requestId).toBe(request.requestId);
    return answer.result;
  }

  return {
    reader,
    folder,
    list: () => ask(undefined),
    diff: (path, repository = "") => ask({ repository, path }),
  };
}

/** A reader of what the deletion of one conversation would lose, the folder of this one, and its answers. */
export type LossReaderUnderTest = {
  folder: string;
  read(): Promise<LossResult>;
  /** What is counted in the repository of this path; fails when it is not listed, or not read. */
  countsOf(path: string): Promise<LostRepository["counts"]>;
};

/** Builds the reader of an agent that hides these tokens, and creates the conversation's folder. */
export function lossReaderOf(options: Partial<ChangesReaderOptions> = {}): LossReaderUnderTest {
  const home = temporaryHome();
  const folder = join(home, "sessions", CHANGES_CONVERSATION);
  mkdirSync(folder, { recursive: true });
  const reader = new LossReader({ home, tokens: () => [], ...options });

  /** Asks for the loss, and gives the result once checked against the contract. */
  async function read(): Promise<LossResult> {
    const requestId = randomUUID();
    const answer = await reader.answer({
      type: "loss_request",
      requestId,
      conversationId: CHANGES_CONVERSATION,
    });
    expect(LossAnswerSchema.parse(answer).requestId).toBe(requestId);
    return answer.result;
  }

  return {
    folder,
    read,
    countsOf: async (path) => {
      const result = await read();
      let found: LostRepository | undefined;
      if (result.kind === "loss") {
        found = result.repositories.find((repository) => repository.path === path);
      }
      expect(found?.counts).toBeDefined();
      return found?.counts;
    },
  };
}

/** What goes wrong or takes long during a removal. */
export type RemovalCircumstances = {
  /** Why the first session cannot be deleted. */
  failure?: Error;
  /** What the end of the turns waits for. */
  turnsEnd?: Promise<undefined>;
};

/** A remover of the demo conversation with two providers, that conversation's folder, and what it did. */
export type RemoverUnderTest = {
  remover: ConversationRemover;
  folder: string;
  /** Each step before the removal of the folder, in order. */
  steps: string[];
};

/** Builds a remover on a new home. */
export function removerOf({ failure, turnsEnd }: RemovalCircumstances = {}): RemoverUnderTest {
  const home = temporaryHome();
  const folder = join(home, "sessions", FIRST.conversationId);
  const steps: string[] = [];

  /** Notes this step, and whether the folder is still there. */
  function note(step: string): void {
    const place = existsSync(folder) ? "there" : "gone";
    steps.push(`${step}, folder ${place}`);
  }

  const remover = new ConversationRemover({
    home,
    turns: {
      endConversation: async () => {
        steps.push("turns");
        await turnsEnd;
      },
    },
    sessions: [
      {
        deleteSession: () => {
          note("session 1");
          let deleted = Promise.resolve();
          if (failure !== undefined) {
            deleted = Promise.reject(failure);
          }
          return deleted;
        },
      },
      {
        deleteSession: () => {
          note("session 2");
          return Promise.resolve();
        },
      },
    ],
  });
  return { remover, folder, steps };
}

/** The repositories of a list; fails for another result. */
export function repositoriesOf(result: ChangesResult): ChangedRepository[] {
  if (result.kind !== "list") {
    throw new Error(`not a list: ${JSON.stringify(result)}`);
  }
  return result.repositories;
}

/** The text of a diff; fails for another result. */
export function diffTextOf(result: ChangesResult): string {
  if (result.kind !== "diff") {
    throw new Error(`not a diff: ${JSON.stringify(result)}`);
  }
  return result.text;
}
