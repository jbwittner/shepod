import { isDeepStrictEqual } from "node:util";

import {
  AGENT_SHUTDOWN_REASON,
  type AgentModel,
  type AgentUpdate,
  AUTHORIZATION_HEADER,
  BEARER_PREFIX,
  type ChangesAnswer,
  type ChangesRequest,
  CloseCode,
  COMMAND_DETAILS_PROTOCOL_VERSION,
  type ConfigurationMessage,
  type ConnectionState,
  ConnectionStatus,
  type ConversationDelete,
  type ConversationDeleted,
  CoreMessageSchema,
  HEARTBEAT_INTERVAL_MS,
  type Hello,
  HttpStatus,
  log,
  type LossAnswer,
  type LossRequest,
  MessageType,
  MISSING_CONFIGURATION_CLOSE_CODE,
  type QuestionAnswer,
  type QuotaReading,
  type QuotaUpdate,
  type ResumedTurn,
  StandardCloseCode,
  type TurnAck,
  type TurnEvent,
  type TurnStart,
  type TurnStop,
  withoutDetails,
} from "@jbwittner/shepod-common";
import WebSocket from "ws";

import { AgentEnv } from "../config/config.ts";
import { AgentSecretEnv } from "../config/secrets.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import { closeReason } from "./close-reason.ts";
import { cutMissing } from "./hello.ts";

/** First delay before reconnecting, doubled after each attempt that gave no lasting connection. */
const MIN_RETRY_DELAY_MS = 1_000;

/** Longest delay between two connection attempts. */
const MAX_RETRY_DELAY_MS = 30_000;

/** How long a welcomed connection must last for the next delay to be the first one again. */
const LASTING_CONNECTION_MS = 30_000;

/** Factor applied to the delay after each failed attempt. */
const RETRY_DELAY_FACTOR = 2;

/**
 * Longest silence of the core before it counts as gone: two of its pings may come late or be lost.
 * Every version of the core that this agent can talk to sends them.
 */
const CORE_SILENCE_TIMEOUT_MS = 2.5 * HEARTBEAT_INTERVAL_MS;

/** Longest wait for the core to open the WebSocket, once the connection is tried. */
const HANDSHAKE_TIMEOUT_MS = 10_000;

/** What /status says when the core stopped its pings, such as after a power loss of its host. */
const CORE_SILENT_ERROR = "the core no longer answers";

/** Why the agent closes the connection when a turn names a configuration it did not receive. */
const NO_CONFIGURATION_REASON = "the core did not send the configuration of a turn";

/** Why the agent connects again when the core goes on with a turn that it does not hold. */
const UNKNOWN_TURN_REASON = "the core goes on with a turn that the agent does not hold";

/** Why the agent closes a connection whose hello names turns that it has just given up. */
const TURNS_GIVEN_UP_REASON = "the agent has given up the turns of its hello";

/** What the core says about a turn: to start it, to stop it, the reply to its question, or what is settled. */
export type TurnMessage = TurnStart | TurnStop | QuestionAnswer | TurnAck;

/** What the core asks about the folder of a conversation, out of any turn: each has one answer. */
export type FolderRequest = ChangesRequest | LossRequest | ConversationDelete;

/** The answer to such a request. */
export type FolderAnswer = ChangesAnswer | LossAnswer | ConversationDeleted;

/** What the connection needs: where the core is, what to say, how to read the token, and who runs the turns. */
export type CoreConnectionOptions = {
  /** Undefined when the variable is wrong: no attempt is made, since only a restart corrects it. */
  url: string | undefined;
  /** Called for each connection, since what the agent lacks may change between two of them. */
  hello: () => Hello;
  /** Called before each attempt; undefined when the agent has no token, which retries later. */
  readToken: () => string | undefined;
  /** Receives what the core asks about the turns, once it has welcomed the agent. */
  onMessage: (message: TurnMessage) => void;
  /** The turns that the agent still holds, named in the hello of each connection. */
  turns: () => string[];
  /** Goes on with the turns of a welcome; false when only a new hello can settle them. */
  onWelcome: (turns: ResumedTurn[]) => boolean;
  /** Called once when a welcomed connection closes, by either side. */
  onLost: () => void;
  /** Does what is asked about the folder of a conversation; never rejects. */
  answer: (request: FolderRequest) => Promise<FolderAnswer>;
  /** Installs the configurations received, and tells the core which contents it need not send. */
  profiles: ProfileStore;
  /** For the unit tests: a shorter wait for the opening of the WebSocket. */
  handshakeTimeoutMs?: number;
};

/** The agent's WebSocket to the core, reopened with a growing delay whenever it closes. */
export class CoreConnection {
  readonly #options: CoreConnectionOptions;
  #state: ConnectionState = {
    state: ConnectionStatus.disconnected,
    since: new Date().toISOString(),
  };
  #ws: WebSocket | undefined;
  /** The socket the core welcomed, until it closes: turns pass through no other. */
  #welcomedWs: WebSocket | undefined;
  /** The contract version of the core that last welcomed the agent; 0 before the first one. */
  #coreVersion = 0;
  /** When the core last welcomed the agent, as performance.now(): the clock may be set meanwhile. */
  #welcomedAt = 0;
  /** What the core was last told that the agent lacks, by this connection's hello or by an update. */
  #toldMissing: string[] = [];
  /** The models to tell the core, the empty list when they went unknown; undefined when there are none to tell. */
  #models: AgentModel[] | undefined;
  /** True while #models only withdraws a former list: told once, it is forgotten. */
  #isWithdrawingModels = false;
  /** The models that this connection was told; undefined before it is told any. */
  #toldModels: AgentModel[] | undefined;
  #timer: NodeJS.Timeout | undefined;
  #retryDelay = MIN_RETRY_DELAY_MS;
  #isStopped = false;

  /** A connection that does nothing until start() is called. */
  constructor(options: CoreConnectionOptions) {
    this.#options = options;
  }

  /** The current state of the connection, as /status reports it. */
  get state(): ConnectionState {
    return this.#state;
  }

  /** Starts connecting to the core; the connection then reopens by itself whenever it closes. */
  start(): void {
    this.#isStopped = false;
    this.#connect();
  }

  /** Closes the connection for good, without reporting an error, and cancels any retry. */
  stop(): void {
    this.#isStopped = true;
    clearTimeout(this.#timer);
    if (this.#ws !== undefined) {
      this.#ws.close(StandardCloseCode.goingAway, AGENT_SHUTDOWN_REASON);
      // Told now: a core that no longer answers would delay the close event by 30 seconds.
      this.#tellLost(this.#ws);
    }
  }

  /** Closes a connection that the core has not welcomed yet, but whose hello is sent; it then opens again. */
  abortOpening(): void {
    const ws = this.#ws;
    const isWaiting = ws?.readyState === WebSocket.OPEN && this.#welcomedWs !== ws;
    if (isWaiting) {
      ws.close(StandardCloseCode.normal, TURNS_GIVEN_UP_REASON);
    }
  }

  /**
   * Sends what happened during a turn, without the details that an older core would refuse; false when
   * no welcomed connection is open.
   */
  send(message: TurnEvent): boolean {
    let sent = message;
    if (this.#coreVersion < COMMAND_DETAILS_PROTOCOL_VERSION) {
      sent = { ...message, event: withoutDetails(message.event) };
    }
    return this.#sendWelcomed(sent);
  }

  /**
   * Tells the core what the agent now lacks and offers, if that changed; unknown models withdraw a
   * former list. Before the welcome, nothing is sent: the welcome or a later call does it.
   */
  announce(missing: string[], models: AgentModel[] | undefined): void {
    if (models !== undefined) {
      this.#models = models;
      this.#isWithdrawingModels = false;
    } else if (this.#models !== undefined) {
      this.#models = [];
      this.#isWithdrawingModels = true;
    }
    this.#tell(cutMissing(missing));
  }

  /** Sends a reading of the quotas; false when no welcomed connection is open, and it is then lost. */
  sendQuota(reading: QuotaReading): boolean {
    return this.#sendWelcomed({ type: MessageType.quotaUpdate, ...reading });
  }

  /** Sends an agent_update when this connection was not told what is missing, or the models. */
  #tell(missing: string[]): void {
    const isMissingNew = !isDeepStrictEqual(missing, this.#toldMissing);
    const areModelsNew =
      this.#models !== undefined && !isDeepStrictEqual(this.#models, this.#toldModels);
    if (isMissingNew || areModelsNew) {
      const update: AgentUpdate = { type: MessageType.agentUpdate, missing };
      if (areModelsNew) {
        update.models = this.#models;
      }
      const isSent = this.#sendWelcomed(update);
      if (isSent) {
        this.#toldMissing = missing;
      }
      if (isSent && areModelsNew) {
        this.#toldModels = this.#models;
        if (this.#isWithdrawingModels) {
          this.#models = undefined;
          this.#isWithdrawingModels = false;
        }
      }
    }
  }

  /** Sends this message on the connection that the core welcomed; false when there is none open. */
  #sendWelcomed(message: TurnEvent | AgentUpdate | QuotaUpdate): boolean {
    let isSent = false;
    const ws = this.#welcomedWs;
    if (ws !== undefined && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
      isSent = true;
    }
    return isSent;
  }

  /** Opens one connection attempt with the current token, or schedules a retry without one. */
  #connect(): void {
    const { url } = this.#options;
    const token = this.#options.readToken();
    if (url === undefined) {
      this.#setState(ConnectionStatus.disconnected, `${AgentEnv.coreUrl} is wrong`);
    } else if (token === undefined) {
      this.#setState(ConnectionStatus.disconnected, `${AgentSecretEnv.coreToken} is missing`);
      this.#scheduleRetry();
    } else {
      this.#setState(ConnectionStatus.connecting, this.#state.lastError);
      const headers = { [AUTHORIZATION_HEADER]: `${BEARER_PREFIX}${token}` };
      const handshakeTimeout = this.#options.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS;
      const ws = new WebSocket(url, { headers, handshakeTimeout });
      this.#ws = ws;
      // The first error seen explains the close better than the close code does.
      let errorBeforeClose: string | undefined;
      let silenceTimer: NodeJS.Timeout | undefined;

      /** Cuts the connection if no ping comes in time: a core that lost its network closes nothing. */
      function limitSilence(): void {
        clearTimeout(silenceTimer);
        silenceTimer = setTimeout(() => {
          errorBeforeClose = CORE_SILENT_ERROR;
          ws.terminate();
        }, CORE_SILENCE_TIMEOUT_MS);
      }

      ws.on("ping", limitSilence);

      ws.on("open", () => {
        limitSilence();
        const { hello, profiles, turns } = this.#options;
        const message: Hello = {
          ...hello(),
          knownContents: profiles.digests,
          turns: turns(),
        };
        ws.send(JSON.stringify(message));
        this.#toldMissing = message.missing ?? [];
        this.#toldModels = undefined;
      });

      ws.on("message", (data) => {
        // Messages still arrive while the socket closes: neither a welcome nor a turn counts then.
        if (ws.readyState === WebSocket.OPEN) {
          // ws gives a Buffer: its binaryType stays "nodebuffer", never ArrayBuffer nor fragments.
          // eslint-disable-next-line @typescript-eslint/no-base-to-string
          this.#receive(ws, data.toString());
        }
      });

      ws.on("unexpected-response", (_request, response) => {
        if (response.statusCode === HttpStatus.unauthorized) {
          errorBeforeClose = "core token rejected";
        } else {
          errorBeforeClose = `core answered HTTP ${response.statusCode}`;
        }
        ws.terminate();
      });

      ws.on("error", (error) => {
        if (errorBeforeClose === undefined) {
          errorBeforeClose = `core unreachable: ${error.message}`;
        }
      });

      ws.on("close", (code, reason) => {
        clearTimeout(silenceTimer);
        const isCurrentConnection = this.#ws === ws;
        if (isCurrentConnection) {
          const lastError = this.#explainClose(errorBeforeClose, code, reason.toString());
          this.#setState(ConnectionStatus.disconnected, lastError);
          if (lastError !== undefined) {
            log("warn", "disconnected from the core", { code, error: lastError });
          }
          const hasLasted =
            this.#welcomedWs === ws &&
            performance.now() - this.#welcomedAt >= LASTING_CONNECTION_MS;
          if (hasLasted) {
            // Not at the welcome: a core that closes right after it would be tried every second.
            this.#retryDelay = MIN_RETRY_DELAY_MS;
          }
          this.#tellLost(ws);
          this.#scheduleRetry();
        }
      });
    }
  }

  /** Handles a message of the core: its welcome, or a turn once welcomed; any other is ignored and logged. */
  #receive(ws: WebSocket, text: string): void {
    const message = CoreMessageSchema.safeParse(parseJson(text));
    const isWelcomed = this.#welcomedWs === ws;
    if (!message.success) {
      // Without its content, which may hold what the user wrote.
      log("warn", "invalid message from the core ignored");
    } else if (message.data.type !== MessageType.welcome) {
      if (isWelcomed) {
        this.#handle(ws, message.data);
      } else {
        log("warn", "turn message before the core's welcome ignored");
      }
    } else if (!isWelcomed) {
      this.#welcomedWs = ws;
      this.#welcomedAt = performance.now();
      this.#coreVersion = message.data.protocolVersion;
      this.#setState(ConnectionStatus.connected, undefined);
      log("info", "connected to the core", { url: this.#options.url });
      // The models again, since the core may have restarted; what is missing is in the hello.
      this.#tell(this.#toldMissing);
      if (!this.#options.onWelcome(message.data.turns ?? [])) {
        ws.close(StandardCloseCode.normal, UNKNOWN_TURN_REASON);
      }
    }
  }

  /**
   * Installs a configuration, answers about a folder or passes a turn's message on; closes the
   * connection if something lacks.
   */
  #handle(ws: WebSocket, message: ConfigurationMessage | FolderRequest | TurnMessage): void {
    const { profiles, onMessage } = this.#options;
    if (message.type === MessageType.configuration) {
      try {
        profiles.install(message);
      } catch (error: unknown) {
        ws.close(MISSING_CONFIGURATION_CLOSE_CODE, closeReason(String(error)));
      }
    } else if (
      message.type === MessageType.changesRequest ||
      message.type === MessageType.lossRequest ||
      message.type === MessageType.conversationDelete
    ) {
      void this.#answer(ws, message);
    } else {
      let configurationId: string | undefined;
      if (message.type === MessageType.turnStart) {
        configurationId = message.configurationId;
      }
      // With another configuration, the turn could lack a restriction.
      const isReady = configurationId === undefined || profiles.has(configurationId);
      if (isReady) {
        onMessage(message);
      } else {
        ws.close(MISSING_CONFIGURATION_CLOSE_CODE, NO_CONFIGURATION_REASON);
      }
    }
  }

  /** Answers on the connection that asked, if it is still open: the core asks again on the next one. */
  async #answer(ws: WebSocket, request: FolderRequest): Promise<void> {
    const answer = await this.#options.answer(request);
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(answer));
    }
  }

  /** Tells that this socket is lost, unless it was never welcomed or that was already told. */
  #tellLost(ws: WebSocket): void {
    if (this.#welcomedWs === ws) {
      this.#welcomedWs = undefined;
      this.#options.onLost();
    }
  }

  /** Explains why the connection closed, for /status; undefined when it is normal, or after stop(). */
  #explainClose(
    errorBeforeClose: string | undefined,
    code: number,
    reason: string,
  ): string | undefined {
    let explanation: string | undefined;

    if (this.#isStopped) {
      // First: ws gives an error for a connection that is closed while it opens.
      explanation = undefined;
    } else if (errorBeforeClose !== undefined) {
      explanation = errorBeforeClose;
    } else if (code === StandardCloseCode.normal) {
      explanation = undefined;
    } else if (code === StandardCloseCode.goingAway && reason === "") {
      explanation = "core closed the connection";
    } else if (code === StandardCloseCode.goingAway) {
      // The core shuts down, and says so.
      explanation = reason;
    } else {
      explanation = describeRejection(code, reason);
    }

    return explanation;
  }

  /** Schedules the next attempt after the current delay, then doubles the delay up to its max. */
  #scheduleRetry(): void {
    if (!this.#isStopped) {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => {
        this.#connect();
      }, this.#retryDelay);
      this.#retryDelay = Math.min(this.#retryDelay * RETRY_DELAY_FACTOR, MAX_RETRY_DELAY_MS);
    }
  }

  /** Records the new state and since when; lastError is kept only when there is one. */
  #setState(state: ConnectionState["state"], lastError: string | undefined): void {
    const newState: ConnectionState = { state, since: new Date().toISOString() };
    if (lastError !== undefined) {
      newState.lastError = lastError;
    }
    this.#state = newState;
  }
}

/** Explains an unexpected close code: the core's reason for a rejection, otherwise the code. */
function describeRejection(code: number, reason: string): string {
  let description: string;
  const isRejectionByCore =
    code === CloseCode.invalidHello ||
    code === CloseCode.incompatibleVersion ||
    code === CloseCode.alreadyConnected;

  if (isRejectionByCore && reason !== "") {
    description = reason;
  } else if (isRejectionByCore) {
    description = `rejected by the core (code ${code})`;
  } else if (reason !== "") {
    description = `connection closed (code ${code}: ${reason})`;
  } else {
    description = `connection closed (code ${code})`;
  }

  return description;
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
