import { timingSafeEqual } from "node:crypto";

import {
  AgentState,
  type AgentSummary,
  log,
  type QuestionAnswer,
  StandardCloseCode,
  type TurnConfiguration,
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
  /** What the agent lacks to work, by name; empty when it can take turns. */
  missing: string[];
  /** Sends a turn's message to the agent, after its configuration if this changed; throws when the socket is not open. */
  send(message: ConfiguredTurn | TurnStop | QuestionAnswer): void;
  /** Sends this configuration to the agent, unless it has it already; throws when the socket is not open. */
  configure(configuration: TurnConfiguration): void;
  close(code: number, reason: string): void;
};

/** An agent online: its connection, and since when. */
type Online = { connection: AgentConnection; since: Date };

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
   * Binds a connection to its agent: the same instance replaces its previous connection,
   * another instance is refused while the first one is online.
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
      result = { ok: true };
    }
    return result;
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
   * Every known agent for the front end: online with its version, or offline and since when. One
   * that speaks a contract older than this version needs an update.
   */
  list(requiredProtocolVersion: number): AgentSummary[] {
    const summaries: AgentSummary[] = [];
    for (const name of this.knownAgents()) {
      const online = this.#online.get(name);
      if (online !== undefined) {
        summaries.push({
          name,
          state: AgentState.online,
          since: online.since.toISOString(),
          agentVersion: online.connection.agentVersion,
          needsUpdate: online.connection.protocolVersion < requiredProtocolVersion,
          missing: online.connection.missing,
        });
      } else {
        const offlineAgent: AgentSummary = { name, state: AgentState.offline };
        // Absent for an agent that has not connected since the core started.
        const offlineSince = this.#offlineSince.get(name);
        if (offlineSince !== undefined) {
          offlineAgent.since = offlineSince.toISOString();
        }
        summaries.push(offlineAgent);
      }
    }
    return summaries;
  }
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
