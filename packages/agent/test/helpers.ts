import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  type AgentStatus,
  type Hello,
  MessageType,
  PROTOCOL_VERSION,
} from "@jbwittner/shepod-agent-protocol";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { WebSocketServer } from "ws";
import { AgentModule, type AgentModuleOptions, prepareApp } from "../src/agent.module.ts";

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

/** How the fake core answers: a welcome, a 401 on the upgrade, or a close after the hello. */
export type FakeCoreAnswer =
  { kind: "welcome" } | { kind: "unauthorized" } | { kind: "close"; code: number; reason: string };

/** A fake core listening on a free local port, and how to stop it. */
export type FakeCore = { url: string; close(): Promise<void> };

/** Starts a fake core that answers every connection the same way. */
export async function startFakeCore(answer: FakeCoreAnswer): Promise<FakeCore> {
  const server = createServer();
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    if (answer.kind === "unauthorized") {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    } else {
      wss.handleUpgrade(request, socket, head, (ws) => {
        ws.on("message", () => {
          if (answer.kind === "welcome") {
            ws.send(
              JSON.stringify({ type: MessageType.welcome, protocolVersion: PROTOCOL_VERSION }),
            );
          } else {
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

  return { url: `ws://127.0.0.1:${port}`, close };
}

/** A valid hello of the agent "demo". */
export const DEMO_HELLO: Hello = {
  type: MessageType.hello,
  agent: "demo",
  protocolVersion: PROTOCOL_VERSION,
  agentVersion: "0.0.0",
  instanceId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
};
