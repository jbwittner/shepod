import { type AgentEvent, AgentEventKind } from "@jbwittner/shepod-common";

/** Most steps that are kept of one sub-agent: its messages, and its tools. */
export const SUBAGENT_STEPS_MAX = 200;

/** Most characters that are kept of the messages of all the sub-agents of a turn. */
export const SUBAGENT_TEXTS_MAX_LENGTH = 1_000_000;

/**
 * Bounds what one turn gives of the work of its sub-agents, which must neither fill the store nor
 * stop the turn: past the limits, their steps are left out and only counted.
 */
export class SubagentSteps {
  /** How many steps each sub-agent made that were kept, then that were left out, by its tool. */
  readonly #kept = new Map<string, number>();
  readonly #omitted = new Map<string, number>();
  /** The tools of the sub-agents that run and were kept, each with the tool of its sub-agent. */
  readonly #openTools = new Set<string>();
  #textsLength = 0;

  /** This event, or nothing when it is a step too many; the end of a sub-agent says how many it left out. */
  limit(event: AgentEvent): AgentEvent[] {
    let limited: AgentEvent[] = [event];
    if (event.kind === AgentEventKind.subagentText && !event.isTask) {
      const length = this.#textsLength + event.text.length;
      const isKept = this.#count(event.parentToolUseId, length <= SUBAGENT_TEXTS_MAX_LENGTH);
      if (isKept) {
        this.#textsLength = length;
      } else {
        limited = [];
      }
    } else if (event.kind === AgentEventKind.toolStarted && event.parentToolUseId !== undefined) {
      const isKept = this.#count(event.parentToolUseId, true);
      if (isKept) {
        this.#openTools.add(keyOf(event.parentToolUseId, event.toolUseId));
      } else {
        limited = [];
      }
    } else if (event.kind === AgentEventKind.toolFinished && event.parentToolUseId !== undefined) {
      const isKept = this.#openTools.delete(keyOf(event.parentToolUseId, event.toolUseId));
      if (!isKept) {
        limited = [];
      }
    } else if (event.kind === AgentEventKind.toolFinished) {
      const omittedSteps = this.#omitted.get(event.toolUseId);
      if (omittedSteps !== undefined) {
        limited = [{ ...event, omittedSteps }];
      }
    }
    return limited;
  }

  /** Counts a step of this sub-agent; tells whether to keep it, which only a step that fits may be. */
  #count(parentToolUseId: string, isFitting: boolean): boolean {
    const kept = this.#kept.get(parentToolUseId) ?? 0;
    const isKept = isFitting && kept < SUBAGENT_STEPS_MAX;
    if (isKept) {
      this.#kept.set(parentToolUseId, kept + 1);
    } else {
      this.#omitted.set(parentToolUseId, (this.#omitted.get(parentToolUseId) ?? 0) + 1);
    }
    return isKept;
  }
}

/** One text for a tool of a sub-agent, whose id alone may be that of another one's. */
function keyOf(parentToolUseId: string, toolUseId: string): string {
  return JSON.stringify([parentToolUseId, toolUseId]);
}
