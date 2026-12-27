import { SUBAGENT_STEPS_MAX } from "@jbwittner/shepod-common";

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

/** What says that steps are missing, whose number is known at the end only; empty when all were kept. */
export function omittedText({ steps, omittedSteps }: SubagentWork): string {
  let text = "";
  if (omittedSteps > 0) {
    const verb = omittedSteps === 1 ? "was" : "were";
    text = `${omittedSteps} more ${nameSteps(omittedSteps)} ${verb} not kept.`;
  } else if (steps.length >= SUBAGENT_STEPS_MAX) {
    text = `Only the first ${SUBAGENT_STEPS_MAX} steps are kept.`;
  }
  return text;
}

/** The word for this many steps. */
function nameSteps(count: number): string {
  return count === 1 ? "step" : "steps";
}
