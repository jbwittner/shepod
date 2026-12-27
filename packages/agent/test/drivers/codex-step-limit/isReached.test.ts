import { describe, expect, it } from "vitest";

import { CodexStepLimit } from "../../../src/drivers/codex-step-limit.ts";

/** What Codex says, in short: a start, an end, or the usage at the end of a step, with its total. */
type Said = `+${string}` | `-${string}` | number;

const ANSWER: Said[] = ["+agentMessage", "-agentMessage"];
const COMMAND: Said[] = ["+commandExecution", "-commandExecution"];

const REQUEST: Said[] = ["+userMessage", "-userMessage"];
const SEARCH: Said[] = ["+webSearch", "-webSearch"];

/** Whether the limit is reached after each of these, for a turn of at most two steps, or this many. */
function reachedAfter(said: Said[], maxSteps = 2): boolean[] {
  const limit = new CodexStepLimit(maxSteps);
  return said.map((one) => {
    if (typeof one === "number") {
      limit.endStep(one);
    } else if (one.startsWith("+")) {
      limit.startItem(one.slice(1));
    } else {
      limit.completeItem(one.slice(1));
    }
    return limit.isReached;
  });
}

describe("CodexStepLimit.isReached", () => {
  it("lets a turn answer in its last step", () => {
    expect(reachedAfter([...COMMAND, 10, ...ANSWER, 20])).not.toContain(true);
  });

  it("lets a turn answer in its only step, after the message of the user", () => {
    expect(reachedAfter([...REQUEST, ...ANSWER, 10], 1)).not.toContain(true);
  });

  it("lets a turn answer in its last step after a reply or a search of the same step", () => {
    expect(reachedAfter([...COMMAND, 10, ...REQUEST, ...ANSWER, 20])).not.toContain(true);
    expect(reachedAfter([...COMMAND, 10, ...SEARCH, ...ANSWER, 20])).not.toContain(true);
  });

  it("lets a command of an earlier step end during the last answer", () => {
    const said: Said[] = ["+commandExecution", 10, ...ANSWER, "-commandExecution", 20];
    expect(reachedAfter(said)).not.toContain(true);
  });

  it("is true at the end of the last step when it used a tool, even after some text", () => {
    const reached = reachedAfter([...COMMAND, 10, ...ANSWER, ...COMMAND, 20]);
    expect(reached.indexOf(true)).toBe(reached.length - 1);
  });

  it("is true at the end of a last step of which nothing was said", () => {
    expect(reachedAfter([...ANSWER, 10, 20])).toEqual([false, false, false, true]);
  });

  it("is true as soon as another step starts after an answer, such as one to a question", () => {
    const steps: Said[] = [...COMMAND, 10, ...ANSWER, 20];
    expect(reachedAfter([...steps, "+userMessage"]).at(-1)).toBe(true);
    expect(reachedAfter([...steps, 30]).at(-1)).toBe(true);
  });

  it("counts neither the same total again nor the steps of a summary of the history", () => {
    const summary: Said[] = ["+contextCompaction", 5, 6, 7, "-contextCompaction"];
    const reached = reachedAfter([...summary, ...COMMAND, 10, 10, 10, ...ANSWER, 20]);
    expect(reached).not.toContain(true);
  });

  it("counts the steps of the sub-agents, each with its own tokens and summaries", () => {
    const limit = new CodexStepLimit(4);
    limit.endStep(10);
    limit.endStep(10, "first");
    limit.endStep(10, "first");
    limit.startItem("contextCompaction", "second");
    limit.endStep(10, "second");
    limit.completeItem("contextCompaction", "second");
    limit.endStep(20, "second");
    expect(limit.isReached).toBe(false);
    limit.endStep(20);
    expect(limit.isReached).toBe(true);
  });

  it("is true when a sub-agent answers in the last step: its agent needs another one", () => {
    const limit = new CodexStepLimit(2);
    limit.endStep(10);
    limit.startItem("agentMessage", "child");
    limit.completeItem("agentMessage", "child");
    expect(limit.isReached).toBe(false);
    limit.endStep(10, "child");
    expect(limit.isReached).toBe(true);
  });

  it("stays true", () => {
    expect(reachedAfter([10, 20, ...ANSWER]).slice(1)).toEqual([true, true, true]);
  });
});
