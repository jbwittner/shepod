import { mkdtempSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type Hello, PROTOCOL_VERSION } from "@jbwittner/shepod-common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { vi } from "vitest";
import WebSocket from "ws";

import { type AgentServer, createAgentServer } from "../src/agents/agent-socket.ts";
import { type AgentConnection, AgentRegistry } from "../src/agents/registry.ts";
import { type CoreConfig, readConfig } from "../src/config/config.ts";
import { CoreModule, type CoreModuleOptions, prepareApp } from "../src/core.module.ts";

/** The token of each agent, as the core reads them from SHEPOD_CORE_TOKENS. */
export function agentTokens(tokens: Record<string, string>): Map<string, string> {
  return new Map(Object.entries(tokens));
}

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

/** Starts the core's HTTP application with no agent and a ready database, with the given options replaced. */
export async function startCore(overrides: Partial<CoreModuleOptions> = {}): Promise<RunningCore> {
  const options: CoreModuleOptions = {
    config: testConfig(),
    registry: new AgentRegistry(agentTokens({})),
    databaseHealth: { isReady: (): Promise<boolean> => Promise.resolve(true) },
    databaseUrl: UNUSED_DATABASE_URL,
    frontToken: TEST_FRONT_TOKEN,
    ...overrides,
  };
  const app = await NestFactory.create<NestExpressApplication>(CoreModule.register(options), {
    logger: false,
    abortOnError: false,
  });
  prepareApp(app);
  await app.listen(0, "127.0.0.1");
  const url = await app.getUrl();
  return { url, app, close: (): Promise<void> => app.close() };
}

/** Creates a temporary built front end holding only an index.html with this content. */
export function frontEndDir(indexHtml: string): string {
  const dir = mkdtempSync(join(tmpdir(), "shepod-front-"));
  writeFileSync(join(dir, "index.html"), indexHtml);
  return dir;
}

/** A connection of the given instance whose close() is a spy, as the registry receives it. */
export function fakeConnection(instanceId: string): AgentConnection {
  return { instanceId, agentVersion: "0.0.0", protocolVersion: PROTOCOL_VERSION, close: vi.fn() };
}

/** A running agents' server for the agent "demo" (token "token-demo"), on a free local port. */
export type RunningAgentServer = { url: string; registry: AgentRegistry; agents: AgentServer };

/** Starts the agents' server on a free port; the caller closes it with agents.close(). */
export async function startAgentServer(): Promise<RunningAgentServer> {
  const registry = new AgentRegistry(agentTokens({ demo: "token-demo" }));
  const agents = createAgentServer(registry);
  await new Promise<void>((resolve) => {
    agents.server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = agents.server.address() as AddressInfo;
  return { url: `ws://127.0.0.1:${port}`, registry, agents };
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
    ws.on("close", (code) => {
      reject(new Error(`connection closed with ${code} before the welcome`));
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
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  return port;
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
    server.listen(0, "127.0.0.1", resolve);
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
