import {
  API_ERROR_MESSAGE_MAX_LENGTH,
  type ApiError,
  ApiErrorCode,
  cutText,
  isFinalEvent,
  isModelOfAnother,
  log,
  MessageType,
  type QuestionAnswer,
  type TurnEvent,
  unsupportedSetting,
  unsupportedSettingMessage,
} from "@jbwittner/shepod-common";

import {
  type ConfigurationService,
  ResolutionKind,
  type ResolvedConfiguration,
} from "../configuration/configuration.service.ts";
import type {
  ConfiguredTurn,
  TurnGateway,
  TurnListener,
} from "../conversations/conversations.service.ts";
import { type AgentConnection, type AgentRegistry, speaksTurnsContract } from "./registry.ts";

/** A turn that runs: the connection it was given to, and who follows it. */
type GivenTurn = { connection: AgentConnection; listener: TurnListener };

/** What the turns need of the configuration. */
type AgentsConfiguration = Pick<ConfigurationService, "resolve" | "onVersion">;

/**
 * The turns the agents run over their WebSocket, each bound to the connection it was given to:
 * a new connection of the same agent knows nothing of it.
 */
export class AgentTurns implements TurnGateway {
  readonly #registry: AgentRegistry;
  readonly #configuration: AgentsConfiguration;
  readonly #turns = new Map<string, GivenTurn>();

  /** The turns of the agents of this registry, configured by this. */
  constructor(registry: AgentRegistry, configuration: AgentsConfiguration) {
    this.#registry = registry;
    this.#configuration = configuration;
    configuration.onVersion(() => {
      for (const agent of registry.knownAgents()) {
        this.configure(agent);
      }
    });
  }

  /** Why this agent cannot take a turn: offline, too old, not ready or not configured; undefined when it can. */
  refusal(agent: string): ApiError | undefined {
    let refusal = this.#connectionRefusal(agent);
    const configuration = this.configurationOf(agent);
    if (refusal === undefined && configuration.kind === ResolutionKind.refused) {
      const message = `The agent "${agent}" cannot be used: ${configuration.message}`;
      refusal = {
        code: ApiErrorCode.agentNotConfigured,
        message: cutText(message, API_ERROR_MESSAGE_MAX_LENGTH),
      };
    }
    return refusal;
  }

  /**
   * Why this agent cannot answer with this model; undefined when it offers it, when it is its default
   * one, or when the agent is offline, which refusal() tells.
   */
  modelRefusal(agent: string, model: string): ApiError | undefined {
    let refusal: ApiError | undefined;
    const connection = this.#registry.find(agent);
    const isOffered = connection?.model === model || this.#registry.modelsOf(agent).includes(model);
    if (connection !== undefined && !isOffered) {
      const message = `The agent "${agent}" does not offer the model ${model}.`;
      refusal = { code: ApiErrorCode.modelNotOffered, message };
    }
    return refusal;
  }

  /**
   * What the repository gives this agent now, or why it gives nothing usable, such as a setting that
   * the last provider it announced cannot apply, or a sub-agent with a model of another one.
   */
  configurationOf(agent: string): ResolvedConfiguration {
    let resolved = this.#configuration.resolve(agent);
    const provider = this.#registry.providerOf(agent);
    if (resolved.kind === ResolutionKind.ready && provider !== undefined) {
      const unsupported = unsupportedSetting(provider, resolved.configuration);
      const wrong = resolved.configuration.subagents.find(
        ({ model }) => model !== undefined && isModelOfAnother(provider, model),
      );
      if (unsupported !== undefined) {
        const message = unsupportedSettingMessage(unsupported);
        resolved = { kind: ResolutionKind.refused, message };
      } else if (wrong !== undefined) {
        const message = `The sub-agent \`${wrong.name}\` uses the model \`${wrong.model}\`, which ${provider} does not have.`;
        resolved = { kind: ResolutionKind.refused, message };
      }
    }
    return resolved;
  }

  /** Installs its configuration on an agent that is online, ahead of its turns; does nothing without a usable one. */
  configure(agent: string): void {
    const connection = this.#registry.find(agent);
    const resolved = this.configurationOf(agent);
    const isRecent = connection !== undefined && speaksTurnsContract(connection);
    if (isRecent && resolved.kind === ResolutionKind.ready) {
      try {
        connection.configure(resolved.configuration);
      } catch {
        // The connection is closing: the next one starts with the configuration.
        log("warn", "a configuration could not be sent to its agent", { agent });
      }
    }
  }

  /** Why the agent's connection cannot take a turn, whatever its configuration. */
  #connectionRefusal(agent: string): ApiError | undefined {
    let refusal: ApiError | undefined;
    const connection = this.#registry.find(agent);
    if (connection === undefined) {
      refusal = { code: ApiErrorCode.agentOffline, message: `The agent "${agent}" is offline.` };
    } else if (!speaksTurnsContract(connection)) {
      const message = `The agent "${agent}" needs an update to run turns.`;
      refusal = { code: ApiErrorCode.agentNeedsUpdate, message };
    } else if (connection.missing.length > 0) {
      const missing = connection.missing.join(", ");
      const message = `The agent "${agent}" is not ready, to correct: ${missing}.`;
      refusal = {
        code: ApiErrorCode.agentNotReady,
        message: cutText(message, API_ERROR_MESSAGE_MAX_LENGTH),
      };
    }
    return refusal;
  }

  /**
   * Sends the turn to the agent's connection; false, and the listener is never called, when it is
   * offline or too old. An agent that is not ready takes the turn, and fails it with the reason.
   */
  start(agent: string, turn: ConfiguredTurn, listener: TurnListener): boolean {
    let isTaken = false;
    const connection = this.#registry.find(agent);
    const isRecent = connection !== undefined && speaksTurnsContract(connection);
    if (isRecent) {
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
    const connection = this.#connectionRunning(agent, turnId);
    if (connection !== undefined) {
      try {
        connection.send({ type: MessageType.turnStop, turnId });
      } catch {
        // The connection is closing: its turns are then lost, which ends this one too.
        log("warn", "a stop could not be sent to its agent", { agent, turnId });
      }
    }
  }

  /** Asks the agent to stop a turn that the core has ended, then forgets it, even if the agent goes on. */
  abandon(agent: string, turnId: string): void {
    this.stop(agent, turnId);
    this.#turns.delete(turnId);
  }

  /** Sends the user's answer to the agent; false when its connection does not run the turn, or is closing. */
  answer(agent: string, message: QuestionAnswer): boolean {
    let isSent = false;
    const { turnId } = message;
    const connection = this.#connectionRunning(agent, turnId);
    if (connection !== undefined) {
      try {
        connection.send(message);
        isSent = true;
      } catch {
        log("warn", "an answer could not be sent to its agent", { agent, turnId });
      }
    }
    return isSent;
  }

  /** The agent's connection if it runs this turn; undefined when the turn is unknown or on a former one. */
  #connectionRunning(agent: string, turnId: string): AgentConnection | undefined {
    let connection = this.#registry.find(agent);
    if (this.#turns.get(turnId)?.connection !== connection) {
      connection = undefined;
    }
    return connection;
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
