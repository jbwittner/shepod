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
  DELETION_PROTOCOL_VERSION,
  type FileDiff,
  type Loss,
  type LossAnswer,
  type LossRequest,
  type LossResult,
  LossResultKind,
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

/** Why an agent that would not understand is not asked what a deletion would lose. */
const NEEDS_UPDATE_FOR_LOSS: ApiError = {
  code: ApiErrorCode.agentNeedsUpdate,
  message: "This agent is too old to say what would be lost: update it.",
};

/** Why an agent whose token is gone is not asked what a deletion would lose. */
const REMOVED: ApiError = {
  code: ApiErrorCode.agentRemoved,
  message: "This agent was removed. Its files stay on its disk, unless it comes back.",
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
  resolve: (result: ChangesResult | LossResult) => void;
  reject: (error: ChangesRefusedError) => void;
};

/** What the requests need of the registry. */
type Agents = Pick<AgentRegistry, "find" | "knownAgents">;

/**
 * Asks the agents what changed in the folders of their conversations, and what a deletion would lose.
 * Nothing is stored nor logged.
 */
export class AgentChanges {
  readonly #registry: Agents;
  readonly #pending = new Map<string, PendingRequest>();

  /** Asks the agents of this registry. */
  constructor(registry: Agents) {
    this.#registry = registry;
  }

  /** What changed in the folder of this conversation; rejects with ChangesRefusedError. */
  async list(agent: string, conversationId: string): Promise<Changes> {
    const result = await this.#askChanges(agent, conversationId, undefined);
    if (result.kind !== ChangesResultKind.list) {
      throw unavailable(ChangesFailure.unreadable);
    }
    const { kind: _kind, ...changes } = result;
    return changes;
  }

  /** The diff of this file of the conversation's folder; rejects with ChangesRefusedError. */
  async diff(agent: string, conversationId: string, file: ChangedFileName): Promise<FileDiff> {
    const result = await this.#askChanges(agent, conversationId, file);
    if (result.kind !== ChangesResultKind.diff) {
      throw unavailable(ChangesFailure.unreadable);
    }
    const { kind: _kind, ...diff } = result;
    return diff;
  }

  /** What the deletion of this conversation would lose; rejects with ChangesRefusedError. */
  async loss(agent: string, conversationId: string): Promise<Loss> {
    if (!this.#registry.knownAgents().includes(agent)) {
      throw new ChangesRefusedError(REMOVED);
    }
    const request: LossRequest = {
      type: MessageType.lossRequest,
      requestId: randomUUID(),
      conversationId,
    };
    const minimum = { version: DELETION_PROTOCOL_VERSION, refusal: NEEDS_UPDATE_FOR_LOSS };
    const result = await this.#ask(agent, request, minimum);
    if (result.kind !== LossResultKind.loss) {
      throw unavailable(ChangesFailure.unreadable);
    }
    const { kind: _kind, ...loss } = result;
    return loss;
  }

  /** Gives an answer to its request; ignored when it is late, or comes from another connection. */
  receive(connection: AgentConnection, { requestId, result }: ChangesAnswer | LossAnswer): void {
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

  /** Asks for the list of the changes, or for the diff of this file. */
  #askChanges(
    agent: string,
    conversationId: string,
    file: ChangedFileName | undefined,
  ): Promise<ChangesResult | LossResult> {
    const request: ChangesRequest = {
      type: MessageType.changesRequest,
      requestId: randomUUID(),
      conversationId,
    };
    if (file !== undefined) {
      request.file = file;
    }
    return this.#ask(agent, request, { version: CHANGES_PROTOCOL_VERSION, refusal: NEEDS_UPDATE });
  }

  /** Sends the request to an agent of this version at least, and waits for its answer in a limited time. */
  #ask(
    agent: string,
    request: ChangesRequest | LossRequest,
    minimum: { version: number; refusal: ApiError },
  ): Promise<ChangesResult | LossResult> {
    return new Promise((resolve, reject) => {
      const connection = this.#registry.find(agent);
      if (connection === undefined) {
        throw new ChangesRefusedError(OFFLINE);
      }
      if (connection.protocolVersion < minimum.version) {
        throw new ChangesRefusedError(minimum.refusal);
      }
      const { requestId } = request;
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
