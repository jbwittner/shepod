import {
  AgentProvider,
  API_ERROR_MESSAGE_MAX_LENGTH,
  type ApiError,
  ApiErrorCode,
  ATTACHMENTS_PROTOCOL_VERSION,
  cutText,
  isFinalEvent,
  isModelOfAnother,
  log,
  MessageType,
  type QuestionAnswer,
  type ResumedTurn,
  StandardCloseCode,
  type TurnAck,
  type TurnEvent,
  TURNS_RESUME_TIMEOUT_MS,
  type TurnStop,
  unsupportedSetting,
  unsupportedSettingMessage,
} from "@jbwittner/shepod-common";
import type { OnModuleDestroy } from "@nestjs/common";

import {
  type ConfigurationService,
  NOT_READ_MESSAGE,
  ResolutionKind,
  type ResolvedConfiguration,
} from "../configuration/configuration.service.ts";
import type { UnfinishedTurn } from "../conversations/conversation-store.ts";
import type {
  ConfiguredTurn,
  TurnGateway,
  TurnListener,
} from "../conversations/conversations.service.ts";
import { type AgentConnection, type AgentRegistry, speaksTurnsContract } from "./registry.ts";

/** Why the turns were lost of an agent that shut down. */
const STOPPED_MESSAGE = "The agent stopped, turn lost.";

/** Why the turns were lost of an agent that came back with another process. */
const RESTARTED_MESSAGE = "The agent restarted, turn lost.";

/** Why a turn was lost that the agent, once back, does not name. */
const NOT_RUNNING_MESSAGE = "The agent no longer runs this turn, turn lost.";

/** Why the turns were lost of an agent that stayed away for TURNS_RESUME_TIMEOUT_MS. */
const NOT_BACK_MESSAGE = "The agent did not come back within 15 minutes, turn lost.";

/** Why a message with files is refused: an older agent ignores the turn, which would never end. */
const TOO_OLD_FOR_FILES_MESSAGE = "This agent is too old to receive files: update it.";

/** Why the core closes the connection of an agent whose events skip a number. */
const MISSING_EVENT_REASON = "an event of a turn is missing";

/** Why the core closes a connection to which a turn cannot be sent. */
const NOT_SENT_REASON = "a turn could not be sent";

/** A turn that an agent runs, or that waits for its agent. */
type GivenTurn = {
  agent: string;
  listener: TurnListener;
  /** The connection it runs on; undefined while its agent is away. */
  connection: AgentConnection | undefined;
  /** The process it was last sent to; undefined when none got it, or since the start of the core. */
  instanceId: string | undefined;
  /** When it was given to its agent, in milliseconds; undefined when that is not known. */
  startedAt: number | undefined;
  /** True once the agent said something of it, or named it: it must never be given again. */
  isKnown: boolean;
  /** The number of the last event received, which may not be stored yet. */
  received: number;
  /** The number of the last event stored. */
  stored: number;
  /** The number of its final event, once received. */
  finalSequence: number | undefined;
  /** True once the user asked to stop it: each connection is told, until the turn ends. */
  isStopRequested: boolean;
};

/** A turn to give up, and what its user reads; no message for a turn that its agent never received. */
type LostTurn = { turnId: string; message: string | undefined };

/** What the core tells an agent about a turn. */
type TurnMessage = ConfiguredTurn | TurnStop | TurnAck | QuestionAnswer;

/** What the turns need of the configuration. */
type AgentsConfiguration = Pick<ConfigurationService, "resolve" | "onVersion" | "isRead">;

/**
 * The turns the agents run over their WebSocket. A turn outlives its connection: it goes on when its
 * agent comes back with it, and is lost otherwise, or after 15 minutes.
 */
export class AgentTurns implements TurnGateway, OnModuleDestroy {
  readonly #registry: AgentRegistry;
  readonly #configuration: AgentsConfiguration;
  readonly #turns = new Map<string, GivenTurn>();
  /** By agent, what ends the wait for it while turns need it. */
  readonly #timers = new Map<string, NodeJS.Timeout>();
  readonly #changeListeners: ((agent: string) => void)[] = [];
  /** What waits for the turns of the former core to be known. */
  readonly #waitingWorks = new Set<() => void>();
  #isOpen = false;
  #isClosed = false;

  /** The turns of the agents of this registry, configured by this. */
  constructor(registry: AgentRegistry, configuration: AgentsConfiguration) {
    this.#registry = registry;
    this.#configuration = configuration;
    configuration.onVersion(() => {
      for (const agent of registry.knownAgents()) {
        this.configure(agent);
        this.notifyChange(agent);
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

  /** Why this agent cannot receive files: it is too old; undefined when it can, or when it is offline. */
  attachmentsRefusal(agent: string): ApiError | undefined {
    let refusal: ApiError | undefined;
    const connection = this.#registry.find(agent);
    if (connection !== undefined && connection.protocolVersion < ATTACHMENTS_PROTOCOL_VERSION) {
      refusal = { code: ApiErrorCode.agentNeedsUpdate, message: TOO_OLD_FOR_FILES_MESSAGE };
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

  /** The process of this agent that is connected; undefined when it is offline. */
  instanceOf(agent: string): string | undefined {
    return this.#registry.find(agent)?.instanceId;
  }

  /** Why a message for this agent, with this chosen model if any, must wait to start; undefined when it can. */
  waitReason(agent: string, model?: string): string | undefined {
    let reason: string | undefined;
    const connection = this.#registry.find(agent);
    const isRecent = connection !== undefined && speaksTurnsContract(connection);
    const isModelUnknown =
      model !== undefined &&
      model !== connection?.model &&
      connection?.provider === AgentProvider.codex &&
      this.#registry.modelsOf(agent).length === 0;
    if (!isRecent) {
      // Not when it is only not ready: it takes the turn, and says why it fails.
      reason = this.#connectionRefusal(agent)?.message;
    } else if (!this.#configuration.isRead) {
      reason = NOT_READ_MESSAGE;
    } else if (isModelUnknown) {
      reason = `The agent "${agent}" has not given its models yet.`;
    }
    return reason;
  }

  /** Calls this listener, which must not throw, each time waitReason() may have changed for an agent. */
  onChange(listener: (agent: string) => void): void {
    this.#changeListeners.push(listener);
  }

  /** Tells that something changed for this agent, such as the models it offers. */
  notifyChange(agent: string): void {
    if (!this.#isClosed) {
      for (const listener of this.#changeListeners) {
        listener(agent);
      }
    }
  }

  /** Says that the turns of the former core are known: the agents can now be answered. */
  open(): void {
    this.#isOpen = true;
    const waiting = [...this.#waitingWorks];
    this.#waitingWorks.clear();
    for (const work of waiting) {
      work();
    }
  }

  /** Runs this work once the turns of the former core are known, or now; gives what cancels it. */
  whenOpen(work: () => void): () => void {
    if (this.#isOpen) {
      work();
    } else {
      this.#waitingWorks.add(work);
    }
    return () => {
      this.#waitingWorks.delete(work);
    };
  }

  /** Nest's first shutdown step: from now on, no turn is given, stopped, acknowledged nor lost. */
  onModuleDestroy(): void {
    this.#isClosed = true;
    this.#waitingWorks.clear();
    for (const timer of this.#timers.values()) {
      clearTimeout(timer);
    }
    this.#timers.clear();
  }

  /**
   * Gives the turn to the agent; when it cannot, its next connection says that the turn was not received.
   * An agent that is not ready takes the turn, and fails it with the reason.
   */
  start(agent: string, turn: ConfiguredTurn, listener: TurnListener): void {
    if (!this.#isClosed) {
      const given = newTurn(agent, listener);
      given.startedAt = Date.now();
      this.#turns.set(turn.turnId, given);
      const connection = this.#registry.find(agent);
      if (connection !== undefined && speaksTurnsContract(connection)) {
        this.#give(connection, given, turn);
      }
      this.#watchDetached(agent);
    }
  }

  /** Follows a turn that a former core gave to this agent, which has 15 minutes to come back. */
  follow(agent: string, turn: UnfinishedTurn, listener: TurnListener): void {
    const given = newTurn(agent, listener);
    given.received = turn.lastSequence;
    given.stored = turn.lastSequence;
    given.isStopRequested = turn.isStopRequested;
    given.instanceId = turn.instanceId;
    given.startedAt = turn.startedAt?.getTime();
    given.isKnown = turn.lastSequence > 0;
    this.#turns.set(turn.turnId, given);
    this.#watchDetached(agent);
  }

  /** The turns followed on this agent among those that its hello names, with what is stored of each. */
  resumable(agent: string, named: string[]): ResumedTurn[] {
    const resumed: ResumedTurn[] = [];
    for (const turnId of named) {
      const given = this.#turns.get(turnId);
      if (given?.agent === agent) {
        resumed.push({ turnId, sequence: given.stored });
      }
    }
    return resumed;
  }

  /**
   * Settles the turns of an agent whose new connection was welcomed, by what its hello names: they go
   * on, are lost, or are told not received, to start again with the present configuration.
   */
  attach(agent: string, connection: AgentConnection, named: string[]): void {
    this.#stopWatching(agent);
    const isNamed = new Set(named);
    const lost: LostTurn[] = [];
    for (const [turnId, given] of this.#turnsOf(agent)) {
      const { instanceId, startedAt, isKnown } = given;
      const isSameInstance = instanceId === connection.instanceId;
      const wasNeverSent = instanceId === undefined && startedAt !== undefined;
      // Past this time, the agent may have run the turn, then given it up: it would run twice.
      const isRecent = startedAt !== undefined && Date.now() - startedAt < TURNS_RESUME_TIMEOUT_MS;
      const wasNotReceived =
        isSameInstance && !isKnown && isRecent && speaksTurnsContract(connection);
      if (isNamed.has(turnId)) {
        given.connection = connection;
        given.instanceId = connection.instanceId;
        given.isKnown = true;
        this.#sendStop(turnId, given);
      } else if (wasNeverSent || wasNotReceived) {
        lost.push({ turnId, message: undefined });
      } else if (instanceId !== undefined && !isSameInstance) {
        lost.push({ turnId, message: RESTARTED_MESSAGE });
      } else {
        lost.push({ turnId, message: NOT_RUNNING_MESSAGE });
      }
    }
    this.#lose(lost);
    this.#watchDetached(agent);
    this.notifyChange(agent);
  }

  /**
   * Keeps the turns of a connection that closed, for 15 minutes; loses them at once when the agent said
   * that it stops. Those that a newer connection took are not concerned.
   */
  disconnect(agent: string, connection: AgentConnection, hasStopped: boolean): void {
    if (!this.#isClosed) {
      const lost: LostTurn[] = [];
      for (const [turnId, given] of this.#turnsOf(agent)) {
        if (given.connection === connection) {
          given.connection = undefined;
          if (hasStopped) {
            lost.push({ turnId, message: STOPPED_MESSAGE });
          } else {
            given.listener.onDetached();
          }
        }
      }
      this.#lose(lost);
      this.#watchDetached(agent);
    }
  }

  /** Asks the agent to stop this turn, now and at each of its connections; true when it could be told now. */
  stop(agent: string, turnId: string): boolean {
    let isSent = false;
    const given = this.#turns.get(turnId);
    const isRunning = given?.agent === agent && given.finalSequence === undefined;
    if (isRunning) {
      given.isStopRequested = true;
      isSent = this.#sendStop(turnId, given);
    }
    return isSent;
  }

  /** Asks the agent to stop a turn that the core has ended, then forgets it, even if the agent goes on. */
  abandon(agent: string, turnId: string): void {
    this.stop(agent, turnId);
    const given = this.#turns.get(turnId);
    if (given?.connection !== undefined && given.received > 0) {
      // Not stored, but no longer wanted: the agent may wait for it to send what follows.
      this.#send(given.connection, {
        type: MessageType.turnAck,
        turnId,
        sequence: given.received,
      });
    }
    this.#turns.delete(turnId);
  }

  /** Sends the user's answer to the agent; false when its connection does not run the turn, or is closing. */
  answer(agent: string, message: QuestionAnswer): boolean {
    let isSent = false;
    const given = this.#turns.get(message.turnId);
    const isRunning = given?.agent === agent && given.finalSequence === undefined;
    if (isRunning && this.#isPresent(given)) {
      isSent = this.#send(given.connection, message);
    }
    return isSent;
  }

  /** Tells the agent that the events of this turn are stored up to this one; forgets the turn after its final one. */
  acknowledge(turnId: string, sequence: number): void {
    const given = this.#turns.get(turnId);
    if (given !== undefined) {
      given.stored = Math.max(given.stored, sequence);
      if (given.connection !== undefined) {
        this.#send(given.connection, { type: MessageType.turnAck, turnId, sequence });
      }
      if (given.stored === given.finalSequence) {
        this.#turns.delete(turnId);
      }
    }
  }

  /**
   * Gives an event to its turn's listener, once and in order; closes the connection when one is missing.
   * Acknowledges at once what is about a turn that nobody follows, so that the agent forgets it.
   */
  receive(connection: AgentConnection, message: TurnEvent): void {
    const { turnId, sequence, event } = message;
    const given = this.#turns.get(turnId);
    if (given === undefined) {
      this.#send(connection, { type: MessageType.turnAck, turnId, sequence });
    } else if (given.connection === connection && given.finalSequence === undefined) {
      const next = given.received + 1;
      if (sequence === next) {
        given.received = sequence;
        given.isKnown = true;
        if (isFinalEvent(event)) {
          given.finalSequence = sequence;
        }
        given.listener.onEvent(event, sequence);
      } else if (sequence > next && !this.#isClosed) {
        log("warn", "an event of a turn is missing", { agent: given.agent, turnId });
        connection.close(StandardCloseCode.normal, MISSING_EVENT_REASON);
      }
    }
  }

  /** The turns followed on this agent. */
  #turnsOf(agent: string): [string, GivenTurn][] {
    return [...this.#turns].filter(([, given]) => given.agent === agent);
  }

  /** Whether the turn runs on the agent's present connection. */
  #isPresent(given: GivenTurn): given is GivenTurn & { connection: AgentConnection } {
    return given.connection !== undefined && given.connection === this.#registry.find(given.agent);
  }

  /** Sends the turn to this connection; closes it when it cannot, so that the agent comes back. */
  #give(connection: AgentConnection, given: GivenTurn, start: ConfiguredTurn): void {
    if (this.#send(connection, start)) {
      given.connection = connection;
      given.instanceId = connection.instanceId;
    } else {
      connection.close(StandardCloseCode.normal, NOT_SENT_REASON);
    }
  }

  /** Sends the stop of this turn if it was asked and the agent is there; true when it was sent. */
  #sendStop(turnId: string, given: GivenTurn): boolean {
    let isSent = false;
    if (given.isStopRequested && this.#isPresent(given)) {
      isSent = this.#send(given.connection, { type: MessageType.turnStop, turnId });
    }
    return isSent;
  }

  /** Sends this message; false when the connection is closing, or when the core shuts down. */
  #send(connection: AgentConnection, message: TurnMessage): boolean {
    let isSent = false;
    if (!this.#isClosed) {
      try {
        connection.send(message);
        isSent = true;
      } catch {
        // Without the message, which may hold a text of the user.
        const { type, turnId } = message;
        log("warn", "a message could not be sent to its agent", { type, turnId });
      }
    }
    return isSent;
  }

  /** Forgets these turns, then tells the listener of each, unless its final event was received. */
  #lose(lost: LostTurn[]): void {
    const told: { listener: TurnListener; message: string | undefined }[] = [];
    for (const { turnId, message } of lost) {
      const given = this.#turns.get(turnId);
      this.#turns.delete(turnId);
      if (given !== undefined && given.finalSequence === undefined) {
        told.push({ listener: given.listener, message });
      }
    }
    // Told once all are forgotten: a listener that asks for the next turn finds none of them.
    for (const { listener, message } of told) {
      if (message === undefined) {
        listener.onNotReceived();
      } else {
        listener.onLost(message);
      }
    }
  }

  /** Gives an agent 15 minutes to come back when turns wait for it; does nothing if they already run. */
  #watchDetached(agent: string): void {
    const isWaiting = this.#turnsOf(agent).some(([, { connection }]) => connection === undefined);
    if (isWaiting && !this.#timers.has(agent) && !this.#isClosed) {
      const timer = setTimeout(() => {
        this.#timers.delete(agent);
        const lost: LostTurn[] = [];
        for (const [turnId, { connection }] of this.#turnsOf(agent)) {
          if (connection === undefined) {
            lost.push({ turnId, message: NOT_BACK_MESSAGE });
          }
        }
        this.#lose(lost);
      }, TURNS_RESUME_TIMEOUT_MS);
      this.#timers.set(agent, timer);
    }
  }

  /** Ends the wait for an agent that is back. */
  #stopWatching(agent: string): void {
    clearTimeout(this.#timers.get(agent));
    this.#timers.delete(agent);
  }
}

/** A turn followed on this agent, of which nothing was sent nor received yet. */
function newTurn(agent: string, listener: TurnListener): GivenTurn {
  return {
    agent,
    listener,
    connection: undefined,
    instanceId: undefined,
    startedAt: undefined,
    isKnown: false,
    received: 0,
    stored: 0,
    finalSequence: undefined,
    isStopRequested: false,
  };
}
