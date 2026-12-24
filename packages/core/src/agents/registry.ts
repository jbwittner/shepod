import { timingSafeEqual } from "node:crypto";

import {
  AgentProvider,
  type AgentProviderValue,
  AgentState,
  type AgentSummary,
  type AgentUpdate,
  CLAUDE_CODE_MODELS,
  log,
  type QuestionAnswer,
  StandardCloseCode,
  type TurnConfiguration,
  TURNS_PROTOCOL_VERSION,
  type TurnStop,
} from "@jbwittner/shepod-common";

import type { ConfiguredTurn } from "../conversations/conversations.service.ts";

/** Injection token of the registry, which the module receives already built. */
export const AGENT_REGISTRY = Symbol("AgentRegistry");

/** An accepted WebSocket connection of an agent, as the registry keeps it. */
export type AgentConnection = {
  instanceId: string;
  agentVersion: string;
  protocolVersion: number;
  /** What the agent lacks to work, by name; empty when it can take turns. An agent_update changes it. */
  missing: string[];
  /** Whose agent runs the turns; undefined when the hello names none. */
  provider: AgentProviderValue | undefined;
  /** The agent's default model; undefined when the hello names none. */
  model: string | undefined;
  /** The models of the agent's last agent_update to name some, kept from a former connection of its provider. */
  models: string[];
  /** Sends a turn's message to the agent, after its configuration if this changed; throws when the socket is not open. */
  send(message: ConfiguredTurn | TurnStop | QuestionAnswer): void;
  /** Sends this configuration to the agent, unless it has it already; throws when the socket is not open. */
  configure(configuration: TurnConfiguration): void;
  close(code: number, reason: string): void;
};

/** An agent online: its connection, and since when. */
type Online = { connection: AgentConnection; since: Date };

/** What an agent said of its provider, kept once it is offline. */
type Announced = Pick<AgentConnection, "provider" | "model" | "models">;

/** Answer of accept(): accepted, or refused with a reason for the agent. */
export type AcceptResult = { ok: true } | { ok: false; reason: string };

/**
 * The agents the core knows (one token per agent) and those online. With a way to read the tokens
 * again, an agent can be added, or its token changed, without a restart of the core.
 */
export class AgentRegistry {
  #tokens: ReadonlyMap<string, Buffer>;
  readonly #rereadTokens: (() => ReadonlyMap<string, string>) | undefined;
  readonly #online = new Map<string, Online>();
  readonly #offlineSince = new Map<string, Date>();
  /** By agent, from its last accepted connection; in memory only. */
  readonly #announced = new Map<string, Announced>();

  /** A registry of the agents of these tokens, by agent name, read again at each connection when it can be. */
  constructor(
    tokens: ReadonlyMap<string, string>,
    rereadTokens?: () => ReadonlyMap<string, string>,
  ) {
    this.#tokens = toBytes(tokens);
    this.#rereadTokens = rereadTokens;
  }

  /** Names of the agents that have a token, sorted. */
  knownAgents(): string[] {
    return [...this.#tokens.keys()].sort();
  }

  /**
   * Finds the agent that owns this core token, among the tokens read again; undefined when it is missing,
   * empty or unknown. Compares every token in constant time, even after a match: timing reveals nothing.
   */
  authenticate(token: string | undefined): string | undefined {
    let owner: string | undefined;
    const hasToken = token !== undefined && token !== "";
    if (hasToken) {
      this.#refreshTokens();
      const given = Buffer.from(token);
      for (const [agent, expected] of this.#tokens) {
        if (isSameToken(expected, given)) {
          owner = agent;
        }
      }
    }
    return owner;
  }

  /** Reads the tokens again; keeps the last ones when they cannot be read, and never throws. */
  #refreshTokens(): void {
    if (this.#rereadTokens !== undefined) {
      try {
        this.#tokens = toBytes(this.#rereadTokens());
      } catch (error: unknown) {
        log("error", "agents' tokens not read again, the last ones stay", { error: String(error) });
      }
    }
  }

  /**
   * Binds a connection to its agent, with the models last sent for its provider: the same instance
   * replaces its previous connection, another one is refused while the first is online.
   */
  accept(agent: string, connection: AgentConnection): AcceptResult {
    let result: AcceptResult;
    const current = this.#online.get(agent);
    const isAnotherInstance =
      current !== undefined && current.connection.instanceId !== connection.instanceId;

    if (isAnotherInstance) {
      result = { ok: false, reason: "this agent is already connected from another instance" };
    } else {
      if (current !== undefined) {
        const reason = "replaced by a new connection of the same instance";
        current.connection.close(StandardCloseCode.normal, reason);
      }
      this.#online.set(agent, { connection, since: new Date() });
      this.#offlineSince.delete(agent);
      const { provider, model } = connection;
      const former = this.#announced.get(agent);
      const isSameProvider = former !== undefined && former.provider === provider;
      if (isSameProvider) {
        // An agent sends its list only once it knows it: the former one holds until then.
        connection.models = former.models;
      }
      this.#announced.set(agent, { provider, model, models: connection.models });
      result = { ok: true };
    }
    return result;
  }

  /**
   * Records what the agent now lacks and the models it offers, which stay when it names none. Does
   * nothing when this connection is no longer the agent's.
   */
  update(agent: string, connection: AgentConnection, update: AgentUpdate): void {
    const announced = this.#announced.get(agent);
    const isCurrentConnection = this.find(agent) === connection;
    if (isCurrentConnection && announced !== undefined) {
      connection.missing = update.missing;
      if (update.models !== undefined) {
        connection.models = update.models.map((model) => model.name);
        announced.models = connection.models;
      }
    }
  }

  /** The last provider that this agent announced, even if it is offline now; undefined without one. */
  providerOf(agent: string): AgentProviderValue | undefined {
    return this.#announced.get(agent)?.provider;
  }

  /** A copy of the models this agent offers, even if it is offline now; none without a known provider. */
  modelsOf(agent: string): string[] {
    let models: string[] = [];
    const announced = this.#announced.get(agent);
    if (announced?.provider === AgentProvider.claudeCode) {
      models = [...CLAUDE_CODE_MODELS];
    } else if (announced?.provider === AgentProvider.codex) {
      models = [...announced.models];
    }
    return models;
  }

  /** Marks the agent offline when this connection closes, unless a newer one replaced it. */
  release(agent: string, connection: AgentConnection): void {
    const isCurrentConnection = this.#online.get(agent)?.connection === connection;
    if (isCurrentConnection) {
      this.#online.delete(agent);
      this.#offlineSince.set(agent, new Date());
    }
  }

  /** The connection of this agent; undefined when it is offline or unknown. */
  find(agent: string): AgentConnection | undefined {
    return this.#online.get(agent)?.connection;
  }

  /**
   * Every known agent for the front end, online or offline, with what it announced last. One that
   * speaks a contract older than TURNS_PROTOCOL_VERSION needs an update.
   */
  list(): AgentSummary[] {
    const summaries: AgentSummary[] = [];
    for (const name of this.knownAgents()) {
      const summary: AgentSummary = {
        name,
        state: AgentState.offline,
        models: this.modelsOf(name),
      };
      const online = this.#online.get(name);
      // Absent for an agent that has not connected since the core started.
      const offlineSince = this.#offlineSince.get(name);
      if (online !== undefined) {
        summary.state = AgentState.online;
        summary.since = online.since.toISOString();
        summary.agentVersion = online.connection.agentVersion;
        summary.needsUpdate = !speaksTurnsContract(online.connection);
        summary.missing = online.connection.missing;
      } else if (offlineSince !== undefined) {
        summary.since = offlineSince.toISOString();
      }
      const announced = this.#announced.get(name);
      if (announced?.provider !== undefined) {
        summary.provider = announced.provider;
      }
      if (announced?.model !== undefined) {
        summary.model = announced.model;
      }
      summaries.push(summary);
    }
    return summaries;
  }
}

/** Whether this connection speaks a contract recent enough for turns and configurations. */
export function speaksTurnsContract(connection: AgentConnection): boolean {
  return connection.protocolVersion >= TURNS_PROTOCOL_VERSION;
}

/** The tokens as bytes, by agent, ready to be compared. */
function toBytes(tokens: ReadonlyMap<string, string>): Map<string, Buffer> {
  const bytes = new Map<string, Buffer>();
  for (const [agent, token] of tokens) {
    bytes.set(agent, Buffer.from(token));
  }
  return bytes;
}

/** Compares two tokens in constant time; tokens of different lengths are never the same. */
function isSameToken(expected: Buffer, given: Buffer): boolean {
  let isSame = false;
  if (expected.length === given.length) {
    isSame = timingSafeEqual(expected, given);
  }
  return isSame;
}
