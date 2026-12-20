import { timingSafeEqual } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AgentNameSchema, PROTOCOL_VERSION } from "@shepod/agent-protocol";
import type { AgentSummary } from "@shepod/front-api";

/** An accepted WebSocket connection of an agent. */
export type AgentConnection = {
  instanceId: string;
  agentVersion: string;
  protocolVersion: number;
  close(code: number, reason: string): void;
};

type Online = { connection: AgentConnection; since: Date };

export type AcceptResult = { ok: true } | { ok: false; reason: string };

/**
 * The agents the core knows (one file per agent in core_tokens/) and those online.
 * The token files are reread on each call: an added agent or a rotated token takes effect without restart.
 */
export class AgentRegistry {
  readonly #tokensDir: string;
  readonly #online = new Map<string, Online>();
  readonly #offlineSince = new Map<string, Date>();

  constructor(tokensDir: string) {
    this.#tokensDir = tokensDir;
  }

  /** Names of the agents that have a token file, sorted. */
  knownAgents(): string[] {
    let entries: string[];
    try {
      entries = readdirSync(this.#tokensDir);
    } catch {
      return [];
    }
    // Kubernetes projected volumes add "..data" entries: the name schema leaves them out.
    return entries.filter((name) => AgentNameSchema.safeParse(name).success).sort();
  }

  /** The agent whose token is the given one, compared in constant time; undefined when none matches. */
  authenticate(token: string | undefined): string | undefined {
    if (!token) return undefined;
    const given = Buffer.from(token);
    let match: string | undefined;
    for (const agent of this.knownAgents()) {
      const expected = this.#readToken(agent);
      if (expected && expected.length === given.length && timingSafeEqual(expected, given))
        match = agent;
    }
    return match;
  }

  /**
   * Binds a connection to its agent. The same instance replaces its previous connection;
   * another instance is refused while the first one is online.
   */
  accept(agent: string, connection: AgentConnection): AcceptResult {
    const current = this.#online.get(agent);
    if (current && current.connection.instanceId !== connection.instanceId) {
      return { ok: false, reason: "this agent is already connected from another instance" };
    }
    if (current)
      current.connection.close(1000, "replaced by a new connection of the same instance");
    this.#online.set(agent, { connection, since: new Date() });
    this.#offlineSince.delete(agent);
    return { ok: true };
  }

  /** Forgets a connection that closed, unless it was already replaced. */
  release(agent: string, connection: AgentConnection): void {
    if (this.#online.get(agent)?.connection !== connection) return;
    this.#online.delete(agent);
    this.#offlineSince.set(agent, new Date());
  }

  /** Every known agent with its state, for the front end. */
  list(): AgentSummary[] {
    return this.knownAgents().map((name) => {
      const online = this.#online.get(name);
      if (online) {
        return {
          name,
          state: "online",
          since: online.since.toISOString(),
          agentVersion: online.connection.agentVersion,
          needsUpdate: online.connection.protocolVersion !== PROTOCOL_VERSION,
        };
      }
      const since = this.#offlineSince.get(name);
      return since
        ? { name, state: "offline", since: since.toISOString() }
        : { name, state: "offline" };
    });
  }

  #readToken(agent: string): Buffer | undefined {
    try {
      const token = readFileSync(join(this.#tokensDir, agent), "utf8").trim();
      return token ? Buffer.from(token) : undefined;
    } catch {
      return undefined;
    }
  }
}
