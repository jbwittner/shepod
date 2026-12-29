import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import {
  AGENT_SHUTDOWN_REASON,
  AgentMessageSchema,
  ATTACHMENT_DOWNLOAD_PREFIX,
  AttachmentSchema,
  AUTHORIZATION_HEADER,
  CloseCode,
  type ConfigurationMessage,
  HEARTBEAT_INTERVAL_MS,
  HelloSchema,
  HelloVersionSchema,
  HttpStatus,
  isSupportedProtocolVersion,
  log,
  MessageType,
  PROTOCOL_VERSION,
  readBearerToken,
  StandardCloseCode,
  type TurnConfiguration,
  type TurnStart,
  type Welcome,
} from "@jbwittner/shepod-common";
import { WebSocket, WebSocketServer } from "ws";

import type { AttachmentsService } from "../attachments/attachments.service.ts";
import type { ConfiguredTurn } from "../conversations/conversations.service.ts";
import { errorCode } from "../database/error-code.ts";
import type { AgentChanges } from "./agent-changes.ts";
import type { AgentDeletions } from "./agent-deletions.ts";
import type { AgentQuotas } from "./agent-quotas.ts";
import type { AgentTurns } from "./agent-turns.ts";
import { ConfigurationSender } from "./configuration-sender.ts";
import {
  type AgentConnection,
  type AgentRegistry,
  type MessageForAgent,
  speaksTurnsContract,
} from "./registry.ts";

/** Longest wait for the hello once the WebSocket is open. */
const HELLO_TIMEOUT_MS = 5_000;

/** Largest message an agent may send, on top of the bounds of the contract's schemas. */
const MAX_PAYLOAD_BYTES = 1024 * 1024;

/** Longest wait for the agents to answer the closing handshake before their sockets are cut. */
const CLOSING_TIMEOUT_MS = 2_000;

/** Raw HTTP answer to an upgrade request that carries no valid core token. */
const UNAUTHORIZED_RESPONSE =
  "HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";

/** Method of the only plain request that this port answers. */
const DOWNLOAD_METHOD = "GET";

/** Content type of the plain-text answer to a request that is neither an upgrade nor a download. */
const PLAIN_TEXT_HEADERS = { "content-type": "text/plain" };

/** Close reason for a hello that is invalid or names another agent than the token. */
const INVALID_HELLO_REASON = "invalid hello, or agent name does not match the token";

/** The agents' port: its HTTP server, and how to close it with every agent connection. */
export type AgentServer = { server: Server; close(): Promise<void> };

/**
 * Opens the agents' port: one WebSocket per agent, authenticated by its token, then a hello, then its
 * turns. An agent also downloads the files of its conversations there, with the same token.
 */
export function createAgentServer(
  registry: AgentRegistry,
  turns: AgentTurns,
  changes: AgentChanges,
  quotas: AgentQuotas,
  attachments: AttachmentsService,
  deletions: AgentDeletions,
): AgentServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });

  // This port accepts WebSocket upgrades and downloads: any other HTTP request is told so.
  const server = createServer((request, response) => {
    const fileId = downloadedFile(request);
    if (fileId === undefined) {
      response.writeHead(HttpStatus.upgradeRequired, PLAIN_TEXT_HEADERS);
      response.end("WebSocket only\n");
    } else {
      void answerDownload(request, response, fileId, registry, attachments);
    }
  });

  // Heartbeat: a connection that did not answer the previous ping is cut.
  const answeredLastPing = new WeakMap<WebSocket, boolean>();

  server.on("upgrade", (request, socket, head) => {
    // Node hands the socket over without one: a reset would end the process. Not logged: the
    // refusal of a peer without a token already is, once per attempt.
    socket.on("error", () => {
      socket.destroy();
    });
    const agent = authenticate(request, registry);
    if (agent === undefined) {
      // Destroyed once the answer is written: a peer that never closes its side would keep it open.
      socket.end(UNAUTHORIZED_RESPONSE, () => {
        socket.destroy();
      });
    } else {
      wss.handleUpgrade(request, socket, head, (ws) => {
        // With noServer, ws never emits "connection": the heartbeat is set up here.
        answeredLastPing.set(ws, true);
        ws.on("pong", () => {
          answeredLastPing.set(ws, true);
        });
        handleAgentConnection(ws, agent, registry, turns, changes, quotas, deletions);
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
      // An agent that does not answer would outlast the forced exit of the core.
      const closingTimer = setTimeout(() => {
        for (const ws of wss.clients) {
          ws.terminate();
        }
      }, CLOSING_TIMEOUT_MS);
      server.close(() => {
        clearTimeout(closingTimer);
        resolve();
      });
      // The downloads in progress: the WebSockets are no longer among these connections.
      server.closeAllConnections();
    });
  }

  return { server, close };
}

/** The agent of the token of this request; undefined, and logged, when it carries no valid one. */
function authenticate(request: IncomingMessage, registry: AgentRegistry): string | undefined {
  const agent = registry.authenticate(readBearerToken(request.headers[AUTHORIZATION_HEADER]));
  if (agent === undefined) {
    log("warn", "agent rejected: unknown core token", { remote: request.socket.remoteAddress });
  }
  return agent;
}

/** The id of the file that this request downloads; undefined for any other request. */
function downloadedFile({ method, url = "" }: IncomingMessage): string | undefined {
  let fileId: string | undefined;
  if (method === DOWNLOAD_METHOD && url.startsWith(ATTACHMENT_DOWNLOAD_PREFIX)) {
    const id = url.slice(ATTACHMENT_DOWNLOAD_PREFIX.length);
    fileId = AttachmentSchema.shape.id.safeParse(id).data?.toLowerCase();
  }
  return fileId;
}

/** Answers a download: the file if the agent of the token may read it, else a status alone; never rejects. */
async function answerDownload(
  request: IncomingMessage,
  response: ServerResponse,
  fileId: string,
  registry: AgentRegistry,
  attachments: AttachmentsService,
): Promise<void> {
  const agent = authenticate(request, registry);
  let refusal: number | undefined;
  if (agent === undefined) {
    refusal = HttpStatus.unauthorized;
  } else {
    try {
      const isFound = await attachments.sendToAgent(fileId, agent, response);
      if (!isFound) {
        refusal = HttpStatus.notFound;
      }
    } catch (error: unknown) {
      log("warn", "file not sent to its agent", { agent, id: fileId, code: errorCode(error) });
      // The agent tries again.
      refusal = HttpStatus.serviceUnavailable;
    }
  }
  if (refusal !== undefined) {
    response.writeHead(refusal);
    response.end();
  }
}

/** Waits for the agent's hello and answers it once the turns are known, then follows the connection until it closes. */
function handleAgentConnection(
  ws: WebSocket,
  agent: string,
  registry: AgentRegistry,
  turns: AgentTurns,
  changes: AgentChanges,
  quotas: AgentQuotas,
  deletions: AgentDeletions,
): void {
  let connection: AgentConnection | undefined;
  let invalidMessages = 0;
  /** Set with the first message; forgets a hello that still waits for its answer. */
  let cancelAnswer: (() => void) | undefined;
  // ws closes the socket after an error, such as a frame over the limit; unheard, it would crash.
  ws.on("error", (error) => {
    log("warn", "agent connection failed", { agent, code: errorCode(error) });
  });
  const helloTimer = setTimeout(() => {
    ws.close(CloseCode.invalidHello, "no hello received");
  }, HELLO_TIMEOUT_MS);

  ws.on("message", (data) => {
    // ws gives a Buffer: its binaryType stays "nodebuffer", never ArrayBuffer nor fragments.
    // eslint-disable-next-line @typescript-eslint/no-base-to-string
    const text = data.toString();
    if (cancelAnswer === undefined) {
      clearTimeout(helloTimer);
      cancelAnswer = turns.whenOpen(() => {
        // The hello of a socket that is closing must not replace the live connection.
        if (ws.readyState === WebSocket.OPEN) {
          connection = answerHello(ws, agent, registry, turns, text);
          if (connection !== undefined) {
            // After the turns: one of a deleted conversation is stopped first.
            void deletions.sendPending(agent);
          }
        }
      });
    } else if (connection !== undefined) {
      const message = AgentMessageSchema.safeParse(parseJson(text));
      if (!message.success) {
        invalidMessages += 1;
        // Only the first is logged, so that a flood of frames does not flood the logs. Without
        // the message nor the schema's issues, which could quote it.
        if (invalidMessages === 1) {
          log("warn", "invalid message from agent", { agent });
        }
      } else if (message.data.type === MessageType.agentUpdate) {
        registry.update(agent, connection, message.data);
        turns.notifyChange(agent);
      } else if (
        message.data.type === MessageType.changesAnswer ||
        message.data.type === MessageType.lossAnswer
      ) {
        changes.receive(connection, message.data);
      } else if (message.data.type === MessageType.conversationDeleted) {
        void deletions.receive(agent, message.data);
      } else if (message.data.type === MessageType.quotaUpdate) {
        void quotas.receive(agent, connection, message.data);
      } else {
        turns.receive(connection, message.data);
      }
    }
  });

  ws.on("close", (code, reason) => {
    clearTimeout(helloTimer);
    cancelAnswer?.();
    if (connection !== undefined) {
      registry.release(agent, connection);
      changes.disconnect(connection);
      // Both: a proxy that restarts may close with the same code, and the agent then goes on.
      const hasStopped =
        code === StandardCloseCode.goingAway && reason.toString() === AGENT_SHUTDOWN_REASON;
      turns.disconnect(agent, connection, hasStopped);
      log("info", "agent disconnected", { agent, code, invalidMessages });
    }
  });
}

/** Checks the hello and answers it: the accepted connection, or undefined once it is closed. */
function answerHello(
  ws: WebSocket,
  agent: string,
  registry: AgentRegistry,
  turns: AgentTurns,
  text: string,
): AgentConnection | undefined {
  let accepted: AgentConnection | undefined;
  const message = parseJson(text);
  // Read first: the hello of a newer contract may not fit this one's strict schema.
  const announced = HelloVersionSchema.safeParse(message);
  const hello = HelloSchema.safeParse(message);

  if (announced.success && !isSupportedProtocolVersion(announced.data.protocolVersion)) {
    const version = announced.data.protocolVersion;
    log("warn", "agent rejected: incompatible version", { agent, protocolVersion: version });
    const reason = `incompatible contract version ${version}, core speaks ${PROTOCOL_VERSION}`;
    ws.close(CloseCode.incompatibleVersion, reason);
  } else if (!hello.success) {
    log("warn", "agent rejected: invalid hello", { agent });
    ws.close(CloseCode.invalidHello, INVALID_HELLO_REASON);
  } else if (hello.data.agent !== agent) {
    // The core answers for the agent of the token, never for a name read from the message.
    log("warn", "agent rejected: hello names another agent", { agent, named: hello.data.agent });
    ws.close(CloseCode.invalidHello, INVALID_HELLO_REASON);
  } else {
    const sender = new ConfigurationSender(hello.data.knownContents ?? []);

    /** Sends this message; throws when the socket is not open, since ws would drop it in silence. */
    function sendMessage(
      message: ConfigurationMessage | TurnStart | Exclude<MessageForAgent, ConfiguredTurn>,
    ): void {
      assertOpen(ws);
      ws.send(JSON.stringify(message));
    }

    /** Sends this configuration unless the agent has it, and gives its identifier. */
    function sendConfiguration(configuration: TurnConfiguration): string {
      // First: what is prepared counts as received.
      assertOpen(ws);
      const { id, message } = sender.prepare(configuration);
      if (message !== undefined) {
        sendMessage(message);
      }
      return id;
    }

    const candidate: AgentConnection = {
      instanceId: hello.data.instanceId,
      agentVersion: hello.data.agentVersion,
      protocolVersion: hello.data.protocolVersion,
      // Absent from a version 1 agent, which gets no turn anyway.
      missing: hello.data.missing ?? [],
      provider: hello.data.provider,
      model: hello.data.model,
      models: [],
      configure: (configuration: TurnConfiguration): void => {
        sendConfiguration(configuration);
      },
      send: (message: MessageForAgent): void => {
        if (message.type === MessageType.turnStart) {
          const { configuration, ...turn } = message;
          const start: TurnStart = turn;
          if (configuration !== undefined) {
            start.configurationId = sendConfiguration(configuration);
          }
          sendMessage(start);
        } else {
          sendMessage(message);
        }
      },
      close: (code: number, reason: string): void => {
        ws.close(code, reason);
      },
    };
    const decision = registry.accept(agent, candidate);
    if (decision.ok) {
      const welcome: Welcome = { type: MessageType.welcome, protocolVersion: PROTOCOL_VERSION };
      const named = hello.data.turns ?? [];
      if (speaksTurnsContract(candidate)) {
        welcome.turns = turns.resumable(agent, named);
      }
      ws.send(JSON.stringify(welcome));
      // Before any turn, so that the first one does not wait for it.
      turns.configure(agent);
      turns.attach(agent, candidate, named);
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

/** Throws unless this socket is open. */
function assertOpen(ws: WebSocket): void {
  if (ws.readyState !== WebSocket.OPEN) {
    throw new Error("socket not open");
  }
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
