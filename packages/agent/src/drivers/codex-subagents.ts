import { z } from "zod";

import { CodexNotification } from "./codex-notification.ts";

/** The item by which a thread says what it does with a sub-agent. */
export const SUBAGENT_ITEM = "subAgentActivity";

/** What a thread did with a sub-agent; "interacted" is for more work, or for a message alone. */
export const SubagentActivity = {
  started: "started",
  interacted: "interacted",
  completed: "completed",
} as const;

/** How long the turn of a new sub-agent may take to start. */
const FIRST_START_TIMEOUT_MS = 5_000;

/** The same for one that was given more work; after it, it was only given a message. */
const NEXT_START_TIMEOUT_MS = 2_000;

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
  /** The thread that named it first: another sub-agent for the sub-agent of a sub-agent. */
  parentThreadId: string;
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
  /** Until when the turn of each sub-agent that was given work is expected; none once it starts. */
  readonly #expectedUntil = new Map<string, number>();
  /** The sub-agents given more work during a turn: Codex may start another one right after it. */
  readonly #busyWithMore = new Set<string>();

  /** Notes what a notification says of any thread; most say nothing here. */
  receive(method: string, params: unknown): void {
    if (method === CodexNotification.turnStarted) {
      const notified = TurnSchema.safeParse(params).data;
      if (notified !== undefined) {
        this.#turns.set(notified.threadId, notified.turn.id);
        this.#expectedUntil.delete(notified.threadId);
      }
    } else if (method === CodexNotification.turnCompleted) {
      const notified = TurnSchema.safeParse(params).data;
      if (notified !== undefined && this.#turns.get(notified.threadId) === notified.turn.id) {
        this.#turns.delete(notified.threadId);
        const hasMore = this.#busyWithMore.delete(notified.threadId);
        if (hasMore) {
          this.#expectedUntil.set(notified.threadId, Date.now() + NEXT_START_TIMEOUT_MS);
        }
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
    return [...this.#parentsUnder(threadId).keys()];
  }

  /** The turns in progress of the sub-agents of this thread, at any depth. */
  runningUnder(threadId: string): RunningSubagent[] {
    const running: RunningSubagent[] = [];
    for (const [subagent, parentThreadId] of this.#parentsUnder(threadId)) {
      const turnId = this.#turns.get(subagent);
      if (turnId !== undefined) {
        const task = this.#tasks.get(subagent) ?? "";
        running.push({ threadId: subagent, turnId, task, parentThreadId });
      }
    }
    return running;
  }

  /** True while a sub-agent of this thread was just given work that it has not started. */
  isStartExpected(threadId: string): boolean {
    const now = Date.now();
    return this.threadsUnder(threadId).some(
      (subagent) => now < (this.#expectedUntil.get(subagent) ?? 0),
    );
  }

  /** Every sub-agent of this thread, at any depth and the nearest first, with the thread that named it. */
  #parentsUnder(threadId: string): Map<string, string> {
    const parents = new Map<string, string>([[threadId, ""]]);
    // A map also gives what is added while it is read.
    for (const thread of parents.keys()) {
      for (const named of this.#named.get(thread) ?? []) {
        if (!parents.has(named)) {
          parents.set(named, thread);
        }
      }
    }
    parents.delete(threadId);
    return parents;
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
      const isAtWork = this.#turns.has(agentThreadId);
      if (isStart && kind === SubagentActivity.started && !isAtWork) {
        this.#expectedUntil.set(agentThreadId, Date.now() + FIRST_START_TIMEOUT_MS);
      } else if (isStart && kind === SubagentActivity.interacted && !isAtWork) {
        this.#expectedUntil.set(agentThreadId, Date.now() + NEXT_START_TIMEOUT_MS);
      } else if (isStart && kind === SubagentActivity.interacted) {
        this.#busyWithMore.add(agentThreadId);
      }
    }
  }
}
