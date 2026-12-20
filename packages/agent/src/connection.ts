import { CloseCode, type ConnectionState, type Hello, WelcomeSchema } from "@shepod/agent-protocol";
import WebSocket from "ws";
import { log } from "./log.ts";

const MIN_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;

export type CoreConnectionOptions = {
  url: string;
  hello: Hello;
  /** Reread before each attempt: a rotated token takes effect on the next connection. */
  readToken: () => string | undefined;
};

/** The agent's WebSocket to the core, reopened with a growing delay whenever it closes. */
export class CoreConnection {
  readonly #options: CoreConnectionOptions;
  #state: ConnectionState = { state: "disconnected", since: new Date().toISOString() };
  #ws: WebSocket | undefined;
  #timer: NodeJS.Timeout | undefined;
  #delay = MIN_DELAY_MS;
  #stopped = false;

  constructor(options: CoreConnectionOptions) {
    this.#options = options;
  }

  get state(): ConnectionState {
    return this.#state;
  }

  start(): void {
    this.#stopped = false;
    this.#connect();
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#ws?.close(1001, "agent shutting down");
  }

  #connect(): void {
    const token = this.#options.readToken();
    if (!token) {
      this.#setState("disconnected", "core_token is missing");
      this.#retry();
      return;
    }
    this.#setState("connecting", this.#state.lastError);
    const ws = new WebSocket(this.#options.url, { headers: { authorization: `Bearer ${token}` } });
    this.#ws = ws;
    let error: string | undefined;

    ws.on("open", () => ws.send(JSON.stringify(this.#options.hello)));
    ws.on("message", (data) => {
      if (this.#state.state === "connected") return; // The turns come with the next milestones.
      if (WelcomeSchema.safeParse(safeJson(data.toString())).success) {
        this.#delay = MIN_DELAY_MS;
        this.#setState("connected");
        log("info", "connected to the core", { url: this.#options.url });
      }
    });
    ws.on("unexpected-response", (_req, res) => {
      error =
        res.statusCode === 401 ? "core token rejected" : `core answered HTTP ${res.statusCode}`;
      ws.terminate();
    });
    ws.on("error", (err) => {
      error ??= `core unreachable: ${err.message}`;
    });
    ws.on("close", (code, reason) => {
      if (this.#ws !== ws) return;
      const text = reason.toString();
      if (!error && code !== 1000 && code !== 1001) error = rejection(code, text);
      if (!error && code === 1001 && !this.#stopped) error = text || "core closed the connection";
      this.#setState("disconnected", error);
      if (error) log("warn", "disconnected from the core", { code, error });
      this.#retry();
    });
  }

  #retry(): void {
    if (this.#stopped) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#connect(), this.#delay);
    this.#delay = Math.min(this.#delay * 2, MAX_DELAY_MS);
  }

  #setState(state: ConnectionState["state"], lastError?: string): void {
    this.#state = { state, since: new Date().toISOString(), ...(lastError ? { lastError } : {}) };
  }
}

function rejection(code: number, reason: string): string {
  switch (code) {
    case CloseCode.incompatibleVersion:
    case CloseCode.alreadyConnected:
    case CloseCode.invalidHello:
      return reason || `rejected by the core (code ${code})`;
    default:
      return `connection closed (code ${code}${reason ? `: ${reason}` : ""})`;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
