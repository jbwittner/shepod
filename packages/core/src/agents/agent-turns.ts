import {
  API_ERROR_MESSAGE_MAX_LENGTH,
  type ApiError,
  ApiErrorCode,
  isFinalEvent,
  log,
  MessageType,
  type TurnEvent,
  TURNS_PROTOCOL_VERSION,
  type TurnStart,
} from "@jbwittner/shepod-common";

import type { TurnGateway, TurnListener } from "../conversations/conversations.service.ts";
import { cutText } from "../conversations/cut-text.ts";
import type { AgentConnection, AgentRegistry } from "./registry.ts";

/** A turn that runs: the connection it was given to, and who follows it. */
type GivenTurn = { connection: AgentConnection; listener: TurnListener };

/**
 * The turns the agents run over their WebSocket, each bound to the connection it was given to:
 * a new connection of the same agent knows nothing of it.
 */
export class AgentTurns implements TurnGateway {
  readonly #registry: AgentRegistry;
  readonly #turns = new Map<string, GivenTurn>();

  /** The turns of the agents of this registry. */
  constructor(registry: AgentRegistry) {
    this.#registry = registry;
  }

  /** Why this agent cannot take a turn: offline, too old or not ready; undefined when it can. */
  refusal(agent: string): ApiError | undefined {
    let refusal: ApiError | undefined;
    const connection = this.#registry.find(agent);
    if (connection === undefined) {
      refusal = { code: ApiErrorCode.agentOffline, message: `The agent "${agent}" is offline.` };
    } else if (connection.protocolVersion < TURNS_PROTOCOL_VERSION) {
      const message = `The agent "${agent}" needs an update to run turns.`;
      refusal = { code: ApiErrorCode.agentNeedsUpdate, message };
    } else if (connection.missing.length > 0) {
      const missing = connection.missing.join(", ");
      const message = `The agent "${agent}" is not ready, it misses: ${missing}.`;
      refusal = {
        code: ApiErrorCode.agentNotReady,
        message: cutText(message, API_ERROR_MESSAGE_MAX_LENGTH),
      };
    }
    return refusal;
  }

  /** Sends the turn to the agent's connection; false, and the listener is never called, when it cannot. */
  start(agent: string, turn: TurnStart, listener: TurnListener): boolean {
    let isTaken = false;
    const connection = this.#registry.find(agent);
    if (connection !== undefined && this.refusal(agent) === undefined) {
      this.#turns.set(turn.turnId, { connection, listener });
      try {
        connection.send(turn);
        isTaken = true;
      } catch {
        this.#turns.delete(turn.turnId);
        log("warn", "a turn could not be sent to its agent", { agent, turnId: turn.turnId });
      }
    }
    return isTaken;
  }

  /** Asks the agent to stop this turn; does nothing when its connection does not run it. */
  stop(agent: string, turnId: string): void {
    const given = this.#turns.get(turnId);
    const isRunByAgent = given !== undefined && given.connection === this.#registry.find(agent);
    if (isRunByAgent) {
      try {
        given.connection.send({ type: MessageType.turnStop, turnId });
      } catch {
        // The connection is closing: its turns are then lost, which ends this one too.
        log("warn", "a stop could not be sent to its agent", { agent, turnId });
      }
    }
  }

  /** Gives an event to its turn's listener, unless the turn has ended or runs on another connection. */
  receive(connection: AgentConnection, message: TurnEvent): void {
    const given = this.#turns.get(message.turnId);
    const isFromItsConnection = given !== undefined && given.connection === connection;
    if (isFromItsConnection) {
      // Forgotten first, so that nothing the listener does can reach this turn again.
      if (isFinalEvent(message.event)) {
        this.#turns.delete(message.turnId);
      }
      given.listener.onEvent(message.event);
    }
  }

  /** Forgets the turns of a connection that closed or was replaced, and tells each listener once. */
  lose(connection: AgentConnection): void {
    const lost: TurnListener[] = [];
    for (const [turnId, given] of this.#turns) {
      if (given.connection === connection) {
        this.#turns.delete(turnId);
        lost.push(given.listener);
      }
    }
    // Told once all are forgotten: a listener that asks for the next turn finds none of them.
    for (const listener of lost) {
      listener.onLost();
    }
  }
}
