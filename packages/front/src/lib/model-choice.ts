import type { AgentSummary } from "@jbwittner/shepod-common";

/** One choice of the message bar's selector. */
export type ModelOption = { value: string; label: string };

/** What the choices come from: the agent's default model, and those it offers. */
type AgentModels = Pick<AgentSummary, "model" | "models">;

/** The value of the first choice: whatever model the agent uses by default. */
export const DEFAULT_MODEL = "";

/** The choices for this agent, its default model first; none when it has no default model. */
export function modelOptions(agent: AgentModels | undefined): ModelOption[] {
  const options: ModelOption[] = [];
  if (agent?.model !== undefined) {
    options.push({ value: DEFAULT_MODEL, label: `${agent.model} (default)` });
    for (const model of agent.models) {
      if (model !== agent.model) {
        options.push({ value: model, label: model });
      }
    }
  }
  return options;
}

/**
 * The value to select: what the user picked on this page, or else what the conversation recorded.
 * The default when the agent does not offer it any more, so that the selector is never blank.
 */
export function selectedModel(
  picked: string | undefined,
  recorded: string | undefined,
  agent: AgentModels | undefined,
): string {
  const wanted = picked ?? recorded;
  const option = modelOptions(agent).find((one) => one.value === wanted);
  return option?.value ?? DEFAULT_MODEL;
}

/** The model to send with a message for this selected value; undefined for the agent's default. */
export function requestedModel(selected: string): string | undefined {
  let model: string | undefined;
  if (selected !== DEFAULT_MODEL) {
    model = selected;
  }
  return model;
}
