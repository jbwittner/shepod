import type { SubagentWork } from "./conversation-view.ts";

/** How many steps this sub-agent made, those that were not kept included; empty before the first one. */
export function stepsText({ steps, omittedSteps }: SubagentWork): string {
  const count = steps.length + omittedSteps;
  let text = "";
  if (count > 0) {
    text = `${count} ${nameSteps(count)}`;
  }
  return text;
}

/** How many of its steps were not kept; empty when all were. */
export function omittedText({ omittedSteps }: SubagentWork): string {
  let text = "";
  if (omittedSteps > 0) {
    const verb = omittedSteps === 1 ? "was" : "were";
    text = `${omittedSteps} more ${nameSteps(omittedSteps)} ${verb} not kept.`;
  }
  return text;
}

/** The word for this many steps. */
function nameSteps(count: number): string {
  return count === 1 ? "step" : "steps";
}
