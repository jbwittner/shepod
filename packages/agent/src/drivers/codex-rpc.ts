import type { Readable, Writable } from "node:stream";

import { log } from "@jbwittner/shepod-common";
import { z } from "zod";

import { waitAtMost } from "../turns/wait-at-most.ts";

/** How long Codex may take to answer when the caller does not say. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** What the driver asks Codex for: a thread, its turns, and its deletion. */
export const CodexMethod = {
  setSkillRoots: "skills/extraRoots/set",
  listSkills: "skills/list",
  startThread: "thread/start",
  resumeThread: "thread/resume",
  unsubscribeThread: "thread/unsubscribe",
  deleteThread: "thread/delete",
  injectItems: "thread/inject_items",
  startTurn: "turn/start",
  steerTurn: "turn/steer",
  interruptTurn: "turn/interrupt",
  cleanTerminals: "thread/backgroundTerminals/clean",
} as const;

/** How long the end of Codex may come after the failure of a request that it did not answer. */
const END_GRACE_MS = 1_000;

/**
 * Longest line kept without its end, in characters. The longest one of the prototype has 15,000; the
 * output of a command or an image can make a much longer one, but not this long.
 */
const LINE_LENGTH_MAX = 32 * 1024 * 1024;

/** The error code of JSON-RPC for a method that nobody answers. */
const METHOD_NOT_FOUND = -32_601;

/** Any message of Codex: which fields it has tells what it is. */
const MessageSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});

/** What a client needs of the process: its streams, and who ends it when it can no longer be read. */
export type CodexClientOptions = {
  /** What Codex reads. */
  input: Writable;
  /** What Codex writes. */
  output: Readable;
  /** Called once when a line is too long: the client reads nothing more. */
  onLineTooLong: () => void;
};

/** What receives each notification of Codex. */
export type CodexNotificationListener = (method: string, params: unknown) => void;

/** A request that Codex has not answered yet. */
type PendingRequest = {
  method: string;
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  /** Undefined for a request without a time limit. */
  timer: NodeJS.Timeout | undefined;
};

/** The refusal of a request by Codex. Its message is Codex's: it may quote a conversation. */
export class CodexRequestError extends Error {
  readonly code: number;
  readonly method: string;

  /** Keeps Codex's code and words, and the method that was refused. */
  constructor(method: string, code: number, message: string) {
    super(message);
    this.name = "CodexRequestError";
    this.method = method;
    this.code = code;
  }
}

/** A JSON-RPC client of `codex app-server`: one JSON object per line, without a `jsonrpc` field. */
export class CodexClient {
  readonly #input: Writable;
  readonly #output: Readable;
  readonly #onLineTooLong: () => void;
  readonly #pendingRequests = new Map<string | number, PendingRequest>();
  readonly #listeners = new Set<{ notify: CodexNotificationListener }>();
  #nextId = 1;
  #hasEnded = false;
  #hasLoggedUnreadable = false;
  /** The start of a line whose end has not come yet. */
  #unfinishedLine = "";

  /** Listens to Codex at once. */
  constructor({ input, output, onLineTooLong }: CodexClientOptions) {
    this.#input = input;
    this.#output = output;
    this.#onLineTooLong = onLineTooLong;
    output.setEncoding("utf8");
    output.on("data", (chunk: string) => {
      this.#readChunk(chunk);
    });
    // Only the output says that Codex ended: what it wrote before is read first.
    for (const event of ["end", "close", "error"]) {
      output.on(event, () => {
        this.#end();
      });
    }
    input.on("error", () => {
      // Codex reads no more, but its last answers may still be unread: the output's end follows.
    });
  }

  /**
   * Sends a request and resolves to its result. Rejects with a CodexRequestError when Codex refuses
   * it, or an Error when Codex ends or does not answer in time, for which Infinity sets no limit.
   */
  request(
    method: string,
    params: unknown,
    timeoutMs: number = REQUEST_TIMEOUT_MS,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const canAnswer = !this.#hasEnded && this.#input.writable;
      if (canAnswer) {
        const id = this.#nextId;
        this.#nextId += 1;
        let timer: NodeJS.Timeout | undefined;
        // A timer takes Infinity for no delay at all.
        if (timeoutMs !== Infinity) {
          timer = setTimeout(() => {
            this.#pendingRequests.delete(id);
            reject(new Error(`codex did not answer ${method} in ${timeoutMs} ms`));
          }, timeoutMs);
        }
        this.#pendingRequests.set(id, { method, resolve, reject, timer });
        this.#send({ id, method, params });
      } else {
        reject(endedDuring(method));
      }
    });
  }

  /** Sends a notification without parameters, which gets no answer; does nothing once Codex ended. */
  notify(method: string): void {
    this.#send({ method });
  }

  /**
   * Gives every notification to the listener, until the function returned is called. An answer read
   * with notifications reaches its caller after them: listen before sending the request.
   */
  onNotification(listener: CodexNotificationListener): () => void {
    const entry = { notify: listener };
    this.#listeners.add(entry);
    return () => {
      this.#listeners.delete(entry);
    };
  }

  /** Writes a message on its own line, unless Codex reads no more. */
  #send(message: Record<string, unknown>): void {
    if (this.#input.writable) {
      this.#input.write(`${JSON.stringify(message)}\n`);
    }
  }

  /** Reads the lines that a chunk completes, and keeps the rest; gives up when it is too long. */
  #readChunk(chunk: string): void {
    // Not node:readline: it also splits on U+2028 and U+2029, which JSON allows inside a string.
    const lines = chunk.split("\n");
    const rest = lines.pop() ?? "";
    for (const line of lines) {
      this.#receive(`${this.#unfinishedLine}${line}`);
      this.#unfinishedLine = "";
    }
    this.#unfinishedLine += rest;
    if (this.#unfinishedLine.length > LINE_LENGTH_MAX) {
      log("error", "codex wrote a line that is too long", { maxLength: LINE_LENGTH_MAX });
      this.#unfinishedLine = "";
      this.#output.destroy();
      this.#end();
      this.#onLineTooLong();
    }
  }

  /** Gives one line to who waits for it; what is not a message is ignored, and logged the first time. */
  #receive(line: string): void {
    const message = parseMessage(line);
    if (message === undefined) {
      if (!this.#hasLoggedUnreadable) {
        this.#hasLoggedUnreadable = true;
        log("warn", "codex wrote a line that is not a message: ignored, as the next ones");
      }
    } else {
      const { id, method, params, result, error } = message;
      if (method !== undefined && id !== undefined) {
        // Shepod approves nothing by itself: refused, so that Codex never waits in vain.
        const refusal = { code: METHOD_NOT_FOUND, message: `Shepod does not answer ${method}` };
        this.#send({ id, error: refusal });
      } else if (method !== undefined) {
        this.#notifyListeners(method, params);
      } else if (id !== undefined) {
        this.#settle(id, result, error);
      }
    }
  }

  /** Calls every listener, also after one that throws. */
  #notifyListeners(method: string, params: unknown): void {
    for (const listener of this.#listeners) {
      try {
        listener.notify(method, params);
      } catch {
        // Without the error, whose words may quote the conversation.
        log("error", "a notification of codex was not handled", { method });
      }
    }
  }

  /** Ends the request that this answer is for; does nothing when nobody waits for it any more. */
  #settle(
    id: string | number,
    result: unknown,
    error: { code: number; message: string } | undefined,
  ): void {
    const pending = this.#pendingRequests.get(id);
    if (pending !== undefined) {
      this.#pendingRequests.delete(id);
      clearTimeout(pending.timer);
      if (error === undefined) {
        pending.resolve(result);
      } else {
        pending.reject(new CodexRequestError(pending.method, error.code, error.message));
      }
    }
  }

  /** Reads what is left, then rejects every pending request; only the first call does something. */
  #end(): void {
    if (!this.#hasEnded) {
      this.#hasEnded = true;
      if (this.#unfinishedLine !== "") {
        this.#receive(this.#unfinishedLine);
        this.#unfinishedLine = "";
      }
      for (const { method, reject, timer } of this.#pendingRequests.values()) {
        clearTimeout(timer);
        reject(endedDuring(method));
      }
      this.#pendingRequests.clear();
    }
  }
}

/**
 * Waits a little for the end of Codex, after a request that it did not answer: when Codex ends, its
 * requests fail just before. No longer than this time, and not at all when none is left.
 */
export async function waitForEnd(
  ended: Promise<void>,
  longestMs: number = END_GRACE_MS,
): Promise<void> {
  const delayMs = Math.min(END_GRACE_MS, longestMs);
  if (delayMs > 0) {
    await waitAtMost(ended, delayMs);
  }
}

/** The message that a line holds; undefined when it is not JSON, or not a message. */
function parseMessage(line: string): z.infer<typeof MessageSchema> | undefined {
  let content: unknown;
  try {
    content = JSON.parse(line);
  } catch {
    // Left undefined, which is no message either.
  }
  return MessageSchema.safeParse(content).data;
}

/** The error of a request that Codex can no longer answer. */
function endedDuring(method: string): Error {
  return new Error(`codex ended during ${method}`);
}
