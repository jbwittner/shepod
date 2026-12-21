import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";

import {
  type AgentEvent,
  type AgentStatus,
  type Hello,
  MessageType,
  PROTOCOL_VERSION,
  type TurnEvent,
  TurnEventSchema,
  type TurnStart,
} from "@jbwittner/shepod-common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { onTestFinished, vi } from "vitest";
import { WebSocketServer } from "ws";

import { AgentModule, type AgentModuleOptions, prepareApp } from "../src/agent.module.ts";
import { CoreConnection, type CoreConnectionOptions } from "../src/core-connection/connection.ts";
import type { AgentDriver, DriverTurn } from "../src/turns/agent-driver.ts";
import { TurnRunner, type TurnRunnerOptions } from "../src/turns/turn-runner.ts";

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
  await app.listen(0, "127.0.0.1");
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
    server.listen(0, "127.0.0.1", resolve);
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
  sent: TurnEvent[];
  /** The events sent for this turn, in order. */
  eventsOf(turn: TurnStart): AgentEvent[];
};

/** Creates a runner that misses nothing, with the given options replaced; its home lasts one test. */
export function createRunner(overrides: Partial<TurnRunnerOptions> = {}): TestRunner {
  const driver = new FakeDriver();
  const home = mkdtempSync(join(tmpdir(), "shepod-home-"));
  onTestFinished(() => {
    rmSync(home, { recursive: true, force: true });
  });
  const sent: TurnEvent[] = [];
  const runner = new TurnRunner({
    driver,
    home,
    missing: () => [],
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

  return { runner, driver, home, sent, eventsOf };
}

/** Lets everything that waits for no delay happen; needs fake timers. */
export async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}
