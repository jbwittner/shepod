import { createServer, type IncomingMessage, type Server } from "node:http";
import {
  CloseCode,
  HelloSchema,
  isSupportedProtocolVersion,
  PROTOCOL_VERSION,
  type Welcome,
} from "@shepod/agent-protocol";
import { type WebSocket, WebSocketServer } from "ws";
import { log } from "./log.ts";
import type { AgentConnection, AgentRegistry } from "./registry.ts";

const HELLO_TIMEOUT_MS = 5_000;
const HEARTBEAT_MS = 30_000;
const MAX_PAYLOAD = 1024 * 1024;

export type AgentServer = { server: Server; close(): Promise<void> };

/** The agents' port: a WebSocket per agent, authenticated by its core token, then a hello. */
export function createAgentServer(registry: AgentRegistry): AgentServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
  const server = createServer((_req, res) => {
    res.writeHead(426, { "content-type": "text/plain" }).end("WebSocket only\n");
  });

  server.on("upgrade", (req, socket, head) => {
    const agent = registry.authenticate(bearerToken(req));
    if (!agent) {
      log("warn", "agent rejected: unknown core token", { remote: req.socket.remoteAddress });
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, agent, registry));
  });

  // Heartbeat: a connection that did not answer the previous ping is cut.
  const alive = new WeakMap<WebSocket, boolean>();
  wss.on("connection", (ws) => {
    alive.set(ws, true);
    ws.on("pong", () => alive.set(ws, true));
  });
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, HEARTBEAT_MS);

  return {
    server,
    close: () =>
      new Promise((resolve) => {
        clearInterval(heartbeat);
        for (const ws of wss.clients) ws.close(1001, "core shutting down");
        server.close(() => resolve());
      }),
  };
}

function onConnection(ws: WebSocket, agent: string, registry: AgentRegistry): void {
  let connection: AgentConnection | undefined;
  const helloTimer = setTimeout(
    () => ws.close(CloseCode.invalidHello, "no hello received"),
    HELLO_TIMEOUT_MS,
  );

  ws.on("message", (data) => {
    if (connection) {
      // The turns come with the next milestones: nothing else is expected yet.
      log("warn", "unexpected message from agent", { agent });
      return;
    }
    clearTimeout(helloTimer);
    const hello = HelloSchema.safeParse(safeJson(data.toString()));
    if (!hello.success || hello.data.agent !== agent) {
      log("warn", "agent rejected: invalid hello", { agent });
      ws.close(CloseCode.invalidHello, "invalid hello, or agent name does not match the token");
      return;
    }
    if (!isSupportedProtocolVersion(hello.data.protocolVersion)) {
      const reason = `incompatible contract version ${hello.data.protocolVersion}, core speaks ${PROTOCOL_VERSION}`;
      log("warn", "agent rejected: incompatible version", {
        agent,
        protocolVersion: hello.data.protocolVersion,
      });
      ws.close(CloseCode.incompatibleVersion, reason);
      return;
    }
    const candidate: AgentConnection = {
      instanceId: hello.data.instanceId,
      agentVersion: hello.data.agentVersion,
      protocolVersion: hello.data.protocolVersion,
      close: (code, reason) => ws.close(code, reason),
    };
    const accepted = registry.accept(agent, candidate);
    if (!accepted.ok) {
      log("warn", "agent rejected: already connected", {
        agent,
        instanceId: hello.data.instanceId,
      });
      ws.close(CloseCode.alreadyConnected, accepted.reason);
      return;
    }
    connection = candidate;
    ws.send(
      JSON.stringify({ type: "welcome", protocolVersion: PROTOCOL_VERSION } satisfies Welcome),
    );
    log("info", "agent connected", {
      agent,
      instanceId: hello.data.instanceId,
      agentVersion: hello.data.agentVersion,
    });
  });

  ws.on("close", (code) => {
    clearTimeout(helloTimer);
    if (!connection) return;
    registry.release(agent, connection);
    log("info", "agent disconnected", { agent, code });
  });
}

function bearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  return header?.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : undefined;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
