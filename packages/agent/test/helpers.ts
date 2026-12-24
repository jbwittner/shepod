import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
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
  type ConfigurationMessage,
  type Hello,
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
import { onTestFinished, vi } from "vitest";
import { WebSocketServer } from "ws";

import { AgentModule, type AgentModuleOptions, prepareApp } from "../src/agent.module.ts";
import { DiskLock } from "../src/config/disk-lock.ts";
import type { AgentSecrets } from "../src/config/secrets.ts";
import { CoreConnection, type CoreConnectionOptions } from "../src/core-connection/connection.ts";
import type { ClaudeDriverOptions } from "../src/drivers/claude.ts";
import { subagentFiles } from "../src/drivers/claude-subagents.ts";
import { ProfileStore } from "../src/profile/profile-store.ts";
import type { AgentDriver, DriverTurn } from "../src/turns/agent-driver.ts";
import type { QuestionResult } from "../src/turns/question-desk.ts";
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

/** How the fake core answers: a welcome, nothing, a 401 on the upgrade, or a close after the hello. */
export type FakeCoreAnswer =
  | { kind: "welcome" }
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

  server.on("upgrade", (request, socket, head) => {
    if (answer.kind === "unauthorized") {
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
      server.close(() => {
        resolve();
      });
    });
  }

  return { url: `ws://127.0.0.1:${port}`, received, send, disconnect, close };
}

/** A valid hello of the agent "demo". */
export const DEMO_HELLO: Hello = {
  type: MessageType.hello,
  agent: "demo",
  protocolVersion: PROTOCOL_VERSION,
  agentVersion: "0.0.0",
  instanceId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  knownContents: [],
};

/** A connection of the agent "demo" to this address, with the given options replaced. */
export function connectionTo(
  url: string,
  overrides: Partial<CoreConnectionOptions> = {},
): CoreConnection {
  return new CoreConnection({
    url,
    hello: () => DEMO_HELLO,
    readToken: () => "t",
    onMessage: () => {},
    onLost: () => {},
    profiles: new ProfileStore(temporaryHome(), subagentFiles),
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
  sent: TurnEvent[];
  /** The events sent for this turn, in order. */
  eventsOf(turn: TurnStart): AgentEvent[];
};

/** An empty folder that lasts one test. */
export function temporaryHome(): string {
  const home = mkdtempSync(join(tmpdir(), "shepod-home-"));
  onTestFinished(() => {
    // A test may leave folders that cannot be written, as a command of an agent does.
    execFileSync("chmod", ["-R", "u+w", home]);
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

/** Leaves an empty file in this home where Codex keeps its login, and gives its path. */
export function writeCodexLogin(home: string): string {
  const folder = join(home, ".codex");
  mkdirSync(folder);
  const login = join(folder, "auth.json");
  writeFileSync(login, "");
  return login;
}

/** The secrets of a Claude Code agent that has them all, and no other. */
export const SECRETS: AgentSecrets = {
  coreToken: "core",
  claudeToken: "claude",
  openaiKey: undefined,
};

/** The default model of the test runners; not the one of SETTINGS, to tell them apart. */
export const DEFAULT_MODEL = "claude-sonnet-5-6";

/** Creates a runner that misses nothing, with the given options replaced; its home lasts one test. */
export function createRunner(overrides: Partial<TurnRunnerOptions> = {}): TestRunner {
  const driver = new FakeDriver();
  const home = temporaryHome();
  const profiles = new ProfileStore(home, subagentFiles);
  const sent: TurnEvent[] = [];
  const runner = new TurnRunner({
    driver,
    home,
    profiles,
    missing: () => [],
    questionTimeout: 300,
    model: DEFAULT_MODEL,
    send: (event) => {
      // Every event must be one the core accepts, whatever the test is about.
      sent.push(TurnEventSchema.parse(event));
    },
    ...overrides,
  });

  /** The events of one turn among those sent. */
  function eventsOf(turn: TurnStart): AgentEvent[] {
    return sent.filter((message) => message.turnId === turn.turnId).map((message) => message.event);
  }

  return { runner, driver, home, profiles, sent, eventsOf };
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
  /** Whether the conversation's session exists. */
  hasSession = false;
  readonly #script: ClaudeScript;

  /** An SDK whose every query follows this script. */
  constructor(script: ClaudeScript) {
    this.#script = script;
  }

  /** The two functions the driver uses. */
  get sdk(): ClaudeDriverOptions["sdk"] {
    return {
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
    settings: { effort: "high", permissions: "all" },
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
  permissions: "all",
};
