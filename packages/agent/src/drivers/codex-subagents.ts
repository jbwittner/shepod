import { z } from "zod";

import { CodexNotification } from "./codex-notification.ts";

/** The item by which a thread says what it does with a sub-agent. */
const SUBAGENT_ITEM = "subAgentActivity";

/** What a thread does with a sub-agent when it gives it work, or maybe only a message. */
const WORK_KINDS: readonly string[] = ["started", "interacted"];

/** How long the turn of a sub-agent may take to start; after it, it was only given a message. */
const START_TIMEOUT_MS = 2_000;

/** Between the names of a sub-agent's path, such as /root/review/look. */
const PATH_SEPARATOR = "/";

/** An item that names a sub-agent. */
const NamingSchema = z.object({
  threadId: z.string(),
  item: z.object({
    type: z.literal(SUBAGENT_ITEM),
    kind: z.string(),
    agentThreadId: z.string(),
    agentPath: z.string().nullish(),
  }),
});

/** The start or the end of a turn. */
const TurnSchema = z.object({ threadId: z.string(), turn: z.object({ id: z.string() }) });

/** The turn of a sub-agent that works. */
export type RunningSubagent = {
  threadId: string;
  turnId: string;
  /** The name that the model gave to its task. */
  task: string;
  /** False for the sub-agent of a sub-agent. */
  isDirect: boolean;
};

/**
 * Knows which thread started which sub-agents, and which of them work, from the notifications of
 * Codex: it says of no sub-agent that it belongs to a turn, and stops none with it.
 */
export class CodexSubagents {
  /** The sub-agents that each thread named; two of them may name each other. */
  readonly #named = new Map<string, Set<string>>();
  readonly #tasks = new Map<string, string>();
  /** The turn in progress of each thread, whoever owns it. */
  readonly #turns = new Map<string, string>();
  /** When each sub-agent was given work, until its turn starts. */
  readonly #expectedSince = new Map<string, number>();

  /** Notes what a notification says of any thread; most say nothing here. */
  receive(method: string, params: unknown): void {
    if (method === CodexNotification.turnStarted) {
      const notified = TurnSchema.safeParse(params).data;
      if (notified !== undefined) {
        this.#turns.set(notified.threadId, notified.turn.id);
        this.#expectedSince.delete(notified.threadId);
      }
    } else if (method === CodexNotification.turnCompleted) {
      const notified = TurnSchema.safeParse(params).data;
      if (notified !== undefined && this.#turns.get(notified.threadId) === notified.turn.id) {
        this.#turns.delete(notified.threadId);
      }
    } else if (method === CodexNotification.itemStarted) {
      this.#name(params, true);
    } else if (method === CodexNotification.itemCompleted) {
      // The turn may have started since the item did: it is expected no more.
      this.#name(params, false);
    }
  }

  /** The threads of every sub-agent of this one, at any depth. */
  threadsUnder(threadId: string): string[] {
    const found = new Set([threadId]);
    // A set also gives what is added while it is read.
    for (const thread of found) {
      for (const named of this.#named.get(thread) ?? []) {
        found.add(named);
      }
    }
    found.delete(threadId);
    return [...found];
  }

  /** The turns in progress of the sub-agents of this thread, at any depth. */
  runningUnder(threadId: string): RunningSubagent[] {
    const running: RunningSubagent[] = [];
    for (const subagent of this.threadsUnder(threadId)) {
      const turnId = this.#turns.get(subagent);
      if (turnId !== undefined) {
        const task = this.#tasks.get(subagent) ?? "";
        const isDirect = this.#named.get(threadId)?.has(subagent) === true;
        running.push({ threadId: subagent, turnId, task, isDirect });
      }
    }
    return running;
  }

  /** True while a sub-agent of this thread was just given work that it has not started. */
  isStartExpected(threadId: string): boolean {
    const now = Date.now();
    return this.threadsUnder(threadId).some((subagent) => {
      const since = this.#expectedSince.get(subagent);
      return since !== undefined && now - since < START_TIMEOUT_MS;
    });
  }

  /** Notes the sub-agent that this item names, if it is one, and that its turn is expected. */
  #name(params: unknown, isStart: boolean): void {
    const naming = NamingSchema.safeParse(params).data;
    if (naming !== undefined) {
      const { threadId, item } = naming;
      const { agentThreadId, agentPath, kind } = item;
      const named = this.#named.get(threadId) ?? new Set();
      named.add(agentThreadId);
      this.#named.set(threadId, named);
      this.#tasks.set(agentThreadId, agentPath?.split(PATH_SEPARATOR).at(-1) ?? "");
      if (isStart && WORK_KINDS.includes(kind) && !this.#turns.has(agentThreadId)) {
        this.#expectedSince.set(agentThreadId, Date.now());
      }
    }
  }
}
