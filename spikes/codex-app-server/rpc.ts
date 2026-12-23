import { z } from "zod";

/** The streams of app-server: `input` is what it reads, `output` what it writes. */
export type Streams = { input: NodeJS.WritableStream; output: NodeJS.ReadableStream };

/** One message exchanged with app-server; a line that is not JSON is kept as a string. */
export type Entry = { direction: "sent" | "received"; message: unknown };

/** What receives each notification. */
type NotificationListener = (method: string, params: unknown) => void;

/** What gives the result of a request of the server; it may be a promise. */
type ServerRequestAnswer = (params: unknown) => unknown;

/** A request that app-server has not answered yet. */
type PendingRequest = {
  method: string;
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

/** How long an answer may take when the caller does not say. */
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/** The error code of JSON-RPC for a method that nobody answers. */
const METHOD_NOT_FOUND = -32_601;

/** The error code of JSON-RPC for an answer that failed. */
const INTERNAL_ERROR = -32_603;

/** Any message of app-server: which fields it has tells what it is. */
const MessageSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});

/** The refusal of a request by app-server. */
export class RpcError extends Error {
  readonly code: number;
  readonly method: string;

  /** Keeps the server's code and message, and the method that was refused. */
  constructor(method: string, code: number, message: string) {
    super(message);
    this.name = "RpcError";
    this.method = method;
    this.code = code;
  }
}

/** A JSON-RPC client of `codex app-server`: one JSON object per line, without a `jsonrpc` field. */
export class AppServerClient {
  private readonly input: NodeJS.WritableStream;
  private readonly onEntry: (entry: Entry) => void;
  private readonly pendingRequests = new Map<string | number, PendingRequest>();
  private readonly serverRequestAnswers = new Map<string, ServerRequestAnswer>();
  private readonly notificationListeners = new Set<NotificationListener>();
  private readonly stopListeners = new Set<() => void>();
  private nextId = 1;
  private hasStopped = false;
  private unfinishedLine = "";

  /** Listens to app-server at once; `onEntry` gets every message, as it is sent or received. */
  constructor(streams: Streams, onEntry: (entry: Entry) => void) {
    this.input = streams.input;
    this.onEntry = onEntry;
    streams.output.setEncoding("utf8");
    streams.output.on("data", (chunk: string) => {
      this.readChunk(chunk);
    });
    // Either stream may break first, and an "error" without a listener would end this process.
    for (const event of ["end", "close", "error"]) {
      streams.output.on(event, () => {
        this.stop();
      });
    }
    streams.input.on("error", () => {
      this.stop();
    });
  }

  /**
   * Sends a request and resolves to its result. Rejects with an RpcError when it is refused, or an
   * Error when no answer comes in time or app-server stops.
   */
  request(
    method: string,
    params: unknown,
    timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (this.hasStopped) {
        reject(new Error(`app-server stopped during ${method}`));
      } else {
        const id = this.nextId;
        this.nextId += 1;
        const timer = setTimeout(() => {
          this.pendingRequests.delete(id);
          reject(new Error(`no answer to ${method} in ${timeoutMs} ms`));
        }, timeoutMs);
        this.pendingRequests.set(id, { method, resolve, reject, timer });
        this.send({ id, method, params });
      }
    });
  }

  /** Sends a notification without parameters, which gets no answer. */
  notify(method: string): void {
    this.send({ method });
  }

  /** Gives every notification to the listener; the function returned removes it. */
  onNotification(listener: NotificationListener): () => void {
    this.notificationListeners.add(listener);
    return () => {
      this.notificationListeners.delete(listener);
    };
  }

  /**
   * Answers the server's requests for this method, in place of any earlier answer. When `answer`
   * throws, the server gets an error; so does a request for a method without an answer.
   */
  onServerRequest(method: string, answer: ServerRequestAnswer): void {
    this.serverRequestAnswers.set(method, answer);
  }

  /** Tells the listener, once, that app-server stopped; the function returned removes it. */
  onStopped(listener: () => void): () => void {
    this.stopListeners.add(listener);
    return () => {
      this.stopListeners.delete(listener);
    };
  }

  /** Reports a message, then writes it on its own line. */
  private send(message: Record<string, unknown>): void {
    this.onEntry({ direction: "sent", message });
    this.input.write(`${JSON.stringify(message)}\n`);
  }

  /** Reads the lines that a chunk completes, and keeps the rest for the next one. */
  private readChunk(chunk: string): void {
    // Not node:readline: it also splits on U+2028 and U+2029, which JSON allows inside a string.
    const lines = `${this.unfinishedLine}${chunk}`.split("\n");
    this.unfinishedLine = lines.pop() ?? "";
    for (const line of lines) {
      this.receive(line);
    }
  }

  /** Reports one line, then gives it to who waits for it; an unknown message is only reported. */
  private receive(line: string): void {
    let message: unknown = line;
    try {
      message = JSON.parse(line);
    } catch {
      // The line stays as it is: it is reported, and matches no message below.
    }
    this.onEntry({ direction: "received", message });
    const parsed = MessageSchema.safeParse(message);
    if (parsed.success) {
      const { id, method, params, result, error } = parsed.data;
      if (method !== undefined && id !== undefined) {
        void this.answerServerRequest(id, method, params);
      } else if (method !== undefined) {
        for (const listener of this.notificationListeners) {
          listener(method, params);
        }
      } else if (id !== undefined) {
        this.settle(id, result, error);
      }
    }
  }

  /** Ends the request that this answer is for; an answer that nobody waits for any more is ignored. */
  private settle(
    id: string | number,
    result: unknown,
    error: { code: number; message: string } | undefined,
  ): void {
    const pending = this.pendingRequests.get(id);
    if (pending !== undefined) {
      this.pendingRequests.delete(id);
      clearTimeout(pending.timer);
      if (error === undefined) {
        pending.resolve(result);
      } else {
        pending.reject(new RpcError(pending.method, error.code, error.message));
      }
    }
  }

  /** Sends the result of a server's request, or an error, so that the server never waits in vain. */
  private async answerServerRequest(
    id: string | number,
    method: string,
    params: unknown,
  ): Promise<void> {
    const answer = this.serverRequestAnswers.get(method);
    if (answer === undefined) {
      const message = `Unexpected request: ${method}`;
      this.send({ id, error: { code: METHOD_NOT_FOUND, message } });
    } else {
      let reply: Record<string, unknown>;
      try {
        const result = await answer(params);
        reply = { id, result: result ?? null };
      } catch (error) {
        const message = error instanceof Error ? error.message : "The answer failed.";
        reply = { id, error: { code: INTERNAL_ERROR, message } };
      }
      this.send(reply);
    }
  }

  /** Rejects every pending request and tells the listeners; only the first call does something. */
  private stop(): void {
    if (!this.hasStopped) {
      this.hasStopped = true;
      for (const { method, reject, timer } of this.pendingRequests.values()) {
        clearTimeout(timer);
        reject(new Error(`app-server stopped during ${method}`));
      }
      this.pendingRequests.clear();
      for (const listener of this.stopListeners) {
        listener();
      }
    }
  }
}
