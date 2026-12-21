import { createServer, type Server } from "node:http";

import {
  AUTHORIZATION_HEADER,
  CloseCode,
  HelloSchema,
  HttpStatus,
  isSupportedProtocolVersion,
  log,
  MessageType,
  PROTOCOL_VERSION,
  readBearerToken,
  StandardCloseCode,
  type Welcome,
} from "@jbwittner/shepod-common";
import { type WebSocket, WebSocketServer } from "ws";

import type { AgentConnection, AgentRegistry } from "./registry.ts";

/** Longest wait for the hello once the WebSocket is open. */
const HELLO_TIMEOUT_MS = 5_000;

/** Interval between two pings; a connection that did not answer the previous one is cut. */
export const HEARTBEAT_INTERVAL_MS = 30_000;

/** Largest message an agent may send, on top of the bounds of the contract's schemas. */
const MAX_PAYLOAD_BYTES = 1024 * 1024;

/** Raw HTTP answer to an upgrade request that carries no valid core token. */
const UNAUTHORIZED_RESPONSE =
  "HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";

/** Content type of the plain-text answer to a request that is not a WebSocket upgrade. */
const PLAIN_TEXT_HEADERS = { "content-type": "text/plain" };

/** Close reason for a hello that is invalid or names another agent than the token. */
const INVALID_HELLO_REASON = "invalid hello, or agent name does not match the token";

/** The agents' port: its HTTP server, and how to close it with every agent connection. */
export type AgentServer = { server: Server; close(): Promise<void> };

/** Opens the agents' port: one WebSocket per agent, authenticated by its token, then a hello. */
export function createAgentServer(registry: AgentRegistry): AgentServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });

  // This port only accepts WebSocket upgrades: a plain HTTP request is told so.
  const server = createServer((_request, response) => {
    response.writeHead(HttpStatus.upgradeRequired, PLAIN_TEXT_HEADERS);
    response.end("WebSocket only\n");
  });

  // Heartbeat: a connection that did not answer the previous ping is cut.
  const answeredLastPing = new WeakMap<WebSocket, boolean>();

  server.on("upgrade", (request, socket, head) => {
    const token = readBearerToken(request.headers[AUTHORIZATION_HEADER]);
    const agent = registry.authenticate(token);
    if (agent === undefined) {
      log("warn", "agent rejected: unknown core token", { remote: request.socket.remoteAddress });
      socket.end(UNAUTHORIZED_RESPONSE);
    } else {
      wss.handleUpgrade(request, socket, head, (ws) => {
        // With noServer, ws never emits "connection": the heartbeat is set up here.
        answeredLastPing.set(ws, true);
        ws.on("pong", () => {
          answeredLastPing.set(ws, true);
        });
        handleAgentConnection(ws, agent, registry);
      });
    }
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (answeredLastPing.get(ws) === true) {
        answeredLastPing.set(ws, false);
        ws.ping();
      } else {
        ws.terminate();
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  /** Closes every agent connection, then the port; resolves once the port is closed. */
  function close(): Promise<void> {
    return new Promise((resolve) => {
      clearInterval(heartbeat);
      for (const ws of wss.clients) {
        ws.close(StandardCloseCode.goingAway, "core shutting down");
      }
      server.close(() => {
        resolve();
      });
    });
  }

  return { server, close };
}

/** Waits for the agent's hello and answers it, then follows the connection until it closes. */
function handleAgentConnection(ws: WebSocket, agent: string, registry: AgentRegistry): void {
  let connection: AgentConnection | undefined;
  const helloTimer = setTimeout(() => {
    ws.close(CloseCode.invalidHello, "no hello received");
  }, HELLO_TIMEOUT_MS);

  ws.on("message", (data) => {
    if (connection === undefined) {
      clearTimeout(helloTimer);
      // ws gives a Buffer: its binaryType stays "nodebuffer", never ArrayBuffer nor fragments.
      // eslint-disable-next-line @typescript-eslint/no-base-to-string
      connection = answerHello(ws, agent, registry, data.toString());
    } else {
      // Turns come with the next milestones: nothing else is expected yet.
      log("warn", "unexpected message from agent", { agent });
    }
  });

  ws.on("close", (code) => {
    clearTimeout(helloTimer);
    if (connection !== undefined) {
      registry.release(agent, connection);
      log("info", "agent disconnected", { agent, code });
    }
  });
}

/** Checks the hello and answers it: the accepted connection, or undefined once it is closed. */
function answerHello(
  ws: WebSocket,
  agent: string,
  registry: AgentRegistry,
  text: string,
): AgentConnection | undefined {
  let accepted: AgentConnection | undefined;
  const hello = HelloSchema.safeParse(parseJson(text));

  if (!hello.success) {
    log("warn", "agent rejected: invalid hello", { agent });
    ws.close(CloseCode.invalidHello, INVALID_HELLO_REASON);
  } else if (hello.data.agent !== agent) {
    // The core answers for the agent of the token, never for a name read from the message.
    log("warn", "agent rejected: hello names another agent", { agent, named: hello.data.agent });
    ws.close(CloseCode.invalidHello, INVALID_HELLO_REASON);
  } else if (!isSupportedProtocolVersion(hello.data.protocolVersion)) {
    const version = hello.data.protocolVersion;
    log("warn", "agent rejected: incompatible version", { agent, protocolVersion: version });
    const reason = `incompatible contract version ${version}, core speaks ${PROTOCOL_VERSION}`;
    ws.close(CloseCode.incompatibleVersion, reason);
  } else {
    const candidate: AgentConnection = {
      instanceId: hello.data.instanceId,
      agentVersion: hello.data.agentVersion,
      protocolVersion: hello.data.protocolVersion,
      close: (code: number, reason: string): void => {
        ws.close(code, reason);
      },
    };
    const decision = registry.accept(agent, candidate);
    if (decision.ok) {
      const welcome: Welcome = { type: MessageType.welcome, protocolVersion: PROTOCOL_VERSION };
      ws.send(JSON.stringify(welcome));
      log("info", "agent connected", {
        agent,
        instanceId: candidate.instanceId,
        agentVersion: candidate.agentVersion,
      });
      accepted = candidate;
    } else {
      log("warn", "agent rejected: already connected", { agent, instanceId: candidate.instanceId });
      ws.close(CloseCode.alreadyConnected, decision.reason);
    }
  }

  return accepted;
}

/** Parses JSON text; undefined when the text is not valid JSON. */
function parseJson(text: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Invalid JSON is then rejected by the schema, like any other wrong value.
  }
  return value;
}
