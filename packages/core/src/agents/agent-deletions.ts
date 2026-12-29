import {
  type ConversationDeleted,
  DELETION_PROTOCOL_VERSION,
  DeletionResult,
  log,
  MessageType,
} from "@jbwittner/shepod-common";
import type { OnModuleDestroy, OnModuleInit } from "@nestjs/common";

import type { ConversationStore, PendingDeletion } from "../conversations/conversation-store.ts";
import { errorCode } from "../database/error-code.ts";
import type { AgentRegistry } from "./registry.ts";

/** Between two requests to an agent that did not confirm a deletion: it may have failed. */
const RETRY_INTERVAL_MS = 10 * 60 * 1000;

/** What the deletions need of the store. */
type DeletionStore = Pick<ConversationStore, "pendingDeletions" | "forgetDeletion">;

/** Has the agents delete what they keep of the deleted conversations, asked again until they confirm. */
export class AgentDeletions implements OnModuleInit, OnModuleDestroy {
  readonly #registry: Pick<AgentRegistry, "find">;
  readonly #store: DeletionStore;
  #timer: NodeJS.Timeout | undefined;

  /** The deletions of this store, asked of the agents of this registry. */
  constructor(registry: Pick<AgentRegistry, "find">, store: DeletionStore) {
    this.#registry = registry;
    this.#store = store;
  }

  /** Starts to ask again, at a regular interval. */
  onModuleInit(): void {
    this.#timer = setInterval(() => {
      void this.sendPending();
    }, RETRY_INTERVAL_MS);
  }

  /** Asks nothing more by itself. */
  onModuleDestroy(): void {
    clearInterval(this.#timer);
  }

  /**
   * Asks this agent, or all of them, for the deletions that they did not confirm. One that is offline
   * or too old is asked once it is back or updated. Never rejects.
   */
  async sendPending(agent?: string): Promise<void> {
    for (const deletion of await this.#read()) {
      const connection = this.#registry.find(deletion.agent);
      const isConcerned = agent === undefined || deletion.agent === agent;
      const isRecent =
        connection !== undefined && connection.protocolVersion >= DELETION_PROTOCOL_VERSION;
      if (isConcerned && isRecent) {
        const { conversationId } = deletion;
        try {
          connection.send({ type: MessageType.conversationDelete, conversationId });
        } catch {
          // The socket is closing: the next connection asks again.
          log("warn", "a deletion could not be sent to its agent", { agent: deletion.agent });
        }
      }
    }
  }

  /** Forgets a deletion that this agent confirms; one that failed is logged, and asked again. Never rejects. */
  async receive(agent: string, { conversationId, result }: ConversationDeleted): Promise<void> {
    if (result === DeletionResult.done) {
      try {
        await this.#store.forgetDeletion(conversationId, agent);
      } catch (error: unknown) {
        // Asked again later: the agent then confirms at once.
        const code = errorCode(error);
        log("warn", "the end of a deletion was not stored", { agent, conversationId, code });
      }
    } else {
      log("warn", "an agent could not delete a conversation", { agent, conversationId });
    }
  }

  /** How many deletions each agent did not confirm; none while the store is unavailable. */
  async countByAgent(): Promise<ReadonlyMap<string, number>> {
    const counts = new Map<string, number>();
    for (const { agent } of await this.#read()) {
      counts.set(agent, (counts.get(agent) ?? 0) + 1);
    }
    return counts;
  }

  /** The deletions that no agent confirmed; none, and a log, while the store is unavailable. */
  async #read(): Promise<PendingDeletion[]> {
    let deletions: PendingDeletion[] = [];
    try {
      deletions = await this.#store.pendingDeletions();
    } catch (error: unknown) {
      log("warn", "the pending deletions could not be read", { code: errorCode(error) });
    }
    return deletions;
  }
}
