import type { AgentEvent } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import {
  SUBAGENT_STEPS_MAX,
  SUBAGENT_TEXTS_MAX_LENGTH,
  SubagentSteps,
} from "../../../src/turns/subagent-steps.ts";

/** A message of the sub-agent that this tool shows. */
function messageOf(parentToolUseId: string, text = "Hi", isTask = false): AgentEvent {
  return { kind: "subagent_text", parentToolUseId, text, isTask };
}

/** The start of a tool; with a parent, it is the step of a sub-agent. */
function startOf(toolUseId: string, parentToolUseId?: string): AgentEvent {
  const event: AgentEvent = { kind: "tool_started", toolUseId, name: "Bash", summary: "ls" };
  if (parentToolUseId !== undefined) {
    event.parentToolUseId = parentToolUseId;
  }
  return event;
}

/** The end of a tool; with a parent, it is the step of a sub-agent. */
function endOf(toolUseId: string, parentToolUseId?: string): AgentEvent {
  const event: AgentEvent = { kind: "tool_finished", toolUseId, isError: false };
  if (parentToolUseId !== undefined) {
    event.parentToolUseId = parentToolUseId;
  }
  return event;
}

/** The steps of a turn whose sub-agent "a" has made all those that are kept. */
function fullSteps(): SubagentSteps {
  const steps = new SubagentSteps();
  for (let index = 0; index < SUBAGENT_STEPS_MAX; index += 1) {
    steps.limit(messageOf("a"));
  }
  return steps;
}

describe("SubagentSteps.limit", () => {
  it("gives back what the agent itself does, however long", () => {
    const steps = fullSteps();
    for (const event of [startOf("1"), endOf("1"), { kind: "text_delta", text: "x" } as const]) {
      expect(steps.limit(event)).toEqual([event]);
    }
  });

  it("keeps the first steps of a sub-agent, then says at its end how many it left out", () => {
    const steps = new SubagentSteps();
    steps.limit(startOf("first", "a"));
    for (let index = 1; index < SUBAGENT_STEPS_MAX; index += 1) {
      expect(steps.limit(messageOf("a"))).toHaveLength(1);
    }
    expect(steps.limit(messageOf("a"))).toEqual([]);
    expect(steps.limit(startOf("late", "a"))).toEqual([]);
    expect(steps.limit(endOf("late", "a"))).toEqual([]);
    expect(steps.limit(endOf("first", "a"))).toEqual([endOf("first", "a")]);
    expect(steps.limit(endOf("a"))).toEqual([{ ...endOf("a"), omittedSteps: 2 }]);
  });

  it("counts each sub-agent apart, and never the task it was given", () => {
    const steps = fullSteps();
    const task = messageOf("a", "Review it.", true);
    expect(steps.limit(task)).toEqual([task]);
    expect(steps.limit(messageOf("b"))).toHaveLength(1);
    expect(steps.limit(endOf("a"))).toEqual([endOf("a")]);
  });

  it("leaves out the messages of every sub-agent past a total length, but not their tools", () => {
    const steps = new SubagentSteps();
    expect(steps.limit(messageOf("a", "x".repeat(SUBAGENT_TEXTS_MAX_LENGTH)))).toHaveLength(1);
    expect(steps.limit(messageOf("b", "y"))).toEqual([]);
    expect(steps.limit(startOf("1", "b"))).toHaveLength(1);
    expect(steps.limit(endOf("b"))).toEqual([{ ...endOf("b"), omittedSteps: 1 }]);
  });
});
