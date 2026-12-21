import { timingSafeEqual } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AgentNameSchema,
  PROTOCOL_VERSION,
  StandardCloseCode,
} from "@jbwittner/shepod-agent-protocol";
import { AgentState, type AgentSummary } from "@jbwittner/shepod-front-api";

/** Injection token of the registry, which the module receives already built. */
export const AGENT_REGISTRY = Symbol("AgentRegistry");

/** An accepted WebSocket connection of an agent, as the registry keeps it. */
export type AgentConnection = {
  instanceId: string;
  agentVersion: string;
  protocolVersion: number;
  close(code: number, reason: string): void;
};

/** An agent online: its connection, and since when. */
type Online = { connection: AgentConnection; since: Date };

/** Answer of accept(): accepted, or refused with a reason for the agent. */
export type AcceptResult = { ok: true } | { ok: false; reason: string };

/**
 * The agents the core knows (one token file per agent in core_tokens/) and those online.
 * Token files are reread on each call, so an added agent or a rotated token needs no restart.
 */
export class AgentRegistry {
  readonly #tokensDir: string;
  readonly #online = new Map<string, Online>();
  readonly #offlineSince = new Map<string, Date>();

  /** A registry reading the token files of this core_tokens/ folder. */
  constructor(tokensDir: string) {
    this.#tokensDir = tokensDir;
  }

  /** Names of the agents that have a token file, sorted; empty when the folder is missing. */
  knownAgents(): string[] {
    let names: string[] = [];
    try {
      const entries = readdirSync(this.#tokensDir);
      // Kubernetes projected volumes add "..data" entries: the name schema leaves them out.
      names = entries.filter((entry) => AgentNameSchema.safeParse(entry).success).sort();
    } catch {
      // A missing folder means that no agent is declared yet.
    }
    return names;
  }

  /**
   * Finds the agent that owns this core token; undefined when it is missing, empty or unknown.
   * Every file is compared in constant time, even after a match, so that timing reveals nothing.
   */
  authenticate(token: string | undefined): string | undefined {
    let owner: string | undefined;
    const hasToken = token !== undefined && token !== "";
    if (hasToken) {
      const given = Buffer.from(token);
      for (const agent of this.knownAgents()) {
        const expected = this.#readToken(agent);
        if (expected !== undefined && isSameToken(expected, given)) {
          owner = agent;
        }
      }
    }
    return owner;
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

  /** Every known agent for the front end: online with its version, or offline and since when. */
  list(): AgentSummary[] {
    const summaries: AgentSummary[] = [];
    for (const name of this.knownAgents()) {
      const online = this.#online.get(name);
      if (online !== undefined) {
        summaries.push({
          name,
          state: AgentState.online,
          since: online.since.toISOString(),
          agentVersion: online.connection.agentVersion,
          needsUpdate: online.connection.protocolVersion !== PROTOCOL_VERSION,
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

  /** The token in this agent's file; undefined when the file is missing or empty. */
  #readToken(agent: string): Buffer | undefined {
    let token: Buffer | undefined;
    try {
      const content = readFileSync(join(this.#tokensDir, agent), "utf8").trim();
      if (content !== "") {
        token = Buffer.from(content);
      }
    } catch {
      // A file deleted between the listing and the read: the agent is no longer declared.
    }
    return token;
  }
}

/** Compares two tokens in constant time; tokens of different lengths are never the same. */
function isSameToken(expected: Buffer, given: Buffer): boolean {
  let isSame = false;
  if (expected.length === given.length) {
    isSame = timingSafeEqual(expected, given);
  }
  return isSame;
}
