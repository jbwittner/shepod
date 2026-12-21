import {
  AUTHORIZATION_HEADER,
  BEARER_PREFIX,
  CloseCode,
  type ConnectionState,
  ConnectionStatus,
  type Hello,
  HttpStatus,
  log,
  StandardCloseCode,
  WelcomeSchema,
} from "@jbwittner/shepod-common";
import WebSocket from "ws";

import { AgentSecretEnv } from "../config/secrets.ts";

/** First delay before reconnecting, doubled after each failed attempt. */
const MIN_RETRY_DELAY_MS = 1_000;

/** Longest delay between two connection attempts. */
const MAX_RETRY_DELAY_MS = 30_000;

/** Factor applied to the delay after each failed attempt. */
const RETRY_DELAY_FACTOR = 2;

/** What the connection needs: where the core is, what to say, and how to read the token. */
export type CoreConnectionOptions = {
  url: string;
  hello: Hello;
  /** Called before each attempt; undefined when the agent has no token, which retries later. */
  readToken: () => string | undefined;
};

/** The agent's WebSocket to the core, reopened with a growing delay whenever it closes. */
export class CoreConnection {
  readonly #options: CoreConnectionOptions;
  #state: ConnectionState = {
    state: ConnectionStatus.disconnected,
    since: new Date().toISOString(),
  };
  #ws: WebSocket | undefined;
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
      this.#ws.close(StandardCloseCode.goingAway, "agent shutting down");
    }
  }

  /** Opens one connection attempt with the current token, or schedules a retry without one. */
  #connect(): void {
    const token = this.#options.readToken();
    if (token === undefined) {
      this.#setState(ConnectionStatus.disconnected, `${AgentSecretEnv.coreToken} is missing`);
      this.#scheduleRetry();
    } else {
      this.#setState(ConnectionStatus.connecting, this.#state.lastError);
      const headers = { [AUTHORIZATION_HEADER]: `${BEARER_PREFIX}${token}` };
      const ws = new WebSocket(this.#options.url, { headers });
      this.#ws = ws;
      // The first error seen explains the close better than the close code does.
      let errorBeforeClose: string | undefined;

      ws.on("open", () => {
        ws.send(JSON.stringify(this.#options.hello));
      });

      ws.on("message", (data) => {
        // Turns come with the next milestones: only the welcome matters for now.
        const isWaitingForWelcome = this.#state.state !== ConnectionStatus.connected;
        // ws gives a Buffer: its binaryType stays "nodebuffer", never ArrayBuffer nor fragments.
        // eslint-disable-next-line @typescript-eslint/no-base-to-string
        const isWelcome = WelcomeSchema.safeParse(parseJson(data.toString())).success;
        if (isWaitingForWelcome && isWelcome) {
          this.#retryDelay = MIN_RETRY_DELAY_MS;
          this.#setState(ConnectionStatus.connected, undefined);
          log("info", "connected to the core", { url: this.#options.url });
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
        const isCurrentConnection = this.#ws === ws;
        if (isCurrentConnection) {
          const lastError = this.#explainClose(errorBeforeClose, code, reason.toString());
          this.#setState(ConnectionStatus.disconnected, lastError);
          if (lastError !== undefined) {
            log("warn", "disconnected from the core", { code, error: lastError });
          }
          this.#scheduleRetry();
        }
      });
    }
  }

  /** Explains why the connection closed, for /status; undefined when the close is normal. */
  #explainClose(
    errorBeforeClose: string | undefined,
    code: number,
    reason: string,
  ): string | undefined {
    let explanation: string | undefined;

    if (errorBeforeClose !== undefined) {
      explanation = errorBeforeClose;
    } else if (code === StandardCloseCode.normal) {
      explanation = undefined;
    } else if (code === StandardCloseCode.goingAway) {
      // Code 1001 is sent by the side that shuts down: by this agent on stop(), or by the core.
      if (this.#isStopped) {
        explanation = undefined;
      } else if (reason === "") {
        explanation = "core closed the connection";
      } else {
        explanation = reason;
      }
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
