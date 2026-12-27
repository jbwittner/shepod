import { randomUUID } from "node:crypto";

import {
  type ApiError,
  ApiErrorCode,
  type ChangedFileName,
  type Changes,
  CHANGES_PROTOCOL_VERSION,
  type ChangesAnswer,
  ChangesFailure,
  type ChangesFailureValue,
  type ChangesRequest,
  type ChangesResult,
  ChangesResultKind,
  type FileDiff,
  MessageType,
} from "@jbwittner/shepod-common";

import type { AgentConnection, AgentRegistry } from "./registry.ts";

/** Longest wait for an agent: a little more than the 15 s after which it gives up by itself. */
const ANSWER_TIMEOUT_MS = 20_000;

/** Why nothing can be asked of an agent that is not there. */
const OFFLINE: ApiError = {
  code: ApiErrorCode.agentOffline,
  message: "The agent is offline: its files can be read once it is back.",
};

/** Why nothing is asked of an agent that would not understand. */
const NEEDS_UPDATE: ApiError = {
  code: ApiErrorCode.agentNeedsUpdate,
  message: "This agent is too old to show its changes: update it.",
};

/** What the user reads for each failure of the agent. */
const FAILURE_MESSAGES: Record<ChangesFailureValue, string> = {
  [ChangesFailure.notFound]: "This file is no longer in the folder of the conversation.",
  [ChangesFailure.noGit]: "Git is not installed on the agent.",
  [ChangesFailure.tooLong]: "The agent took too long to read the changes. Try again in a moment.",
  [ChangesFailure.unreadable]: "The agent could not read the changes.",
};

/** The changes cannot be given; the reason is for the user. */
export class ChangesRefusedError extends Error {
  readonly reason: ApiError;

  /** A refusal for this reason. */
  constructor(reason: ApiError) {
    super(reason.message);
    this.name = "ChangesRefusedError";
    this.reason = reason;
  }
}

/** A request that waits for the answer of the connection that received it. */
type PendingRequest = {
  connection: AgentConnection;
  timer: NodeJS.Timeout;
  resolve: (result: ChangesResult) => void;
  reject: (error: ChangesRefusedError) => void;
};

/** Asks the agents what changed in the folders of their conversations. Nothing is stored nor logged. */
export class AgentChanges {
  readonly #registry: Pick<AgentRegistry, "find">;
  readonly #pending = new Map<string, PendingRequest>();

  /** Asks the agents of this registry. */
  constructor(registry: Pick<AgentRegistry, "find">) {
    this.#registry = registry;
  }

  /** What changed in the folder of this conversation; rejects with ChangesRefusedError. */
  async list(agent: string, conversationId: string): Promise<Changes> {
    const result = await this.#ask(agent, conversationId, undefined);
    if (result.kind !== ChangesResultKind.list) {
      throw unavailable(ChangesFailure.unreadable);
    }
    const { kind: _kind, ...changes } = result;
    return changes;
  }

  /** The diff of this file of the conversation's folder; rejects with ChangesRefusedError. */
  async diff(agent: string, conversationId: string, file: ChangedFileName): Promise<FileDiff> {
    const result = await this.#ask(agent, conversationId, file);
    if (result.kind !== ChangesResultKind.diff) {
      throw unavailable(ChangesFailure.unreadable);
    }
    const { kind: _kind, ...diff } = result;
    return diff;
  }

  /** Gives an answer to its request; ignored when it is late, or comes from another connection. */
  receive(connection: AgentConnection, { requestId, result }: ChangesAnswer): void {
    const pending = this.#pending.get(requestId);
    if (pending?.connection === connection) {
      this.#forget(requestId, pending);
      if (result.kind === ChangesResultKind.failed) {
        pending.reject(unavailable(result.reason));
      } else {
        pending.resolve(result);
      }
    }
  }

  /** Ends the requests that this connection will never answer. */
  disconnect(connection: AgentConnection): void {
    for (const [requestId, pending] of this.#pending) {
      if (pending.connection === connection) {
        this.#forget(requestId, pending);
        pending.reject(new ChangesRefusedError(OFFLINE));
      }
    }
  }

  /** Sends the request, and waits for its answer in a limited time. */
  #ask(
    agent: string,
    conversationId: string,
    file: ChangedFileName | undefined,
  ): Promise<ChangesResult> {
    return new Promise((resolve, reject) => {
      const connection = this.#registry.find(agent);
      if (connection === undefined) {
        throw new ChangesRefusedError(OFFLINE);
      }
      if (connection.protocolVersion < CHANGES_PROTOCOL_VERSION) {
        throw new ChangesRefusedError(NEEDS_UPDATE);
      }
      const requestId = randomUUID();
      const request: ChangesRequest = {
        type: MessageType.changesRequest,
        requestId,
        conversationId,
      };
      if (file !== undefined) {
        request.file = file;
      }
      try {
        connection.send(request);
      } catch {
        // The socket is closing: the registry does not know it yet.
        throw new ChangesRefusedError(OFFLINE);
      }
      const timer = setTimeout(() => {
        this.#pending.delete(requestId);
        reject(unavailable(ChangesFailure.tooLong));
      }, ANSWER_TIMEOUT_MS);
      this.#pending.set(requestId, { connection, timer, resolve, reject });
    });
  }

  /** Stops waiting for this request. */
  #forget(requestId: string, pending: PendingRequest): void {
    clearTimeout(pending.timer);
    this.#pending.delete(requestId);
  }
}

/** The refusal for this failure of the agent. */
function unavailable(failure: ChangesFailureValue): ChangesRefusedError {
  const message = FAILURE_MESSAGES[failure];
  return new ChangesRefusedError({ code: ApiErrorCode.changesUnavailable, message });
}
