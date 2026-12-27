import { AgentProvider, type AgentSummary } from "@jbwittner/shepod-common";

/** One choice of the message bar's selector. */
export type ModelOption = { value: string; label: string };

/** What the choices come from: the agent's default model, and those it offers. */
type AgentModels = Pick<AgentSummary, "model" | "models">;

/** The value of the first choice: whatever model the agent uses by default. */
export const DEFAULT_MODEL = "";

/** What a Codex agent may do with the history when another model takes over. */
const MODEL_CHANGE_WARNING = "Codex may replace the history with a summary when the model changes.";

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
 * The value to select: what the user picked, or else what the conversation recorded, among what the agent
 * still offers. The default when it offers neither, so that the selector is never blank.
 */
export function selectedModel(
  picked: string | undefined,
  recorded: string | undefined,
  agent: AgentModels | undefined,
): string {
  const options = modelOptions(agent);
  const offeredPick = options.find((one) => one.value === picked);
  const offeredRecord = options.find((one) => one.value === recorded);
  const selected = offeredPick ?? offeredRecord;
  return selected?.value ?? DEFAULT_MODEL;
}

/** The model to send with a message for this selected value; undefined for the agent's default. */
export function requestedModel(selected: string): string | undefined {
  let model: string | undefined;
  if (selected !== DEFAULT_MODEL) {
    model = selected;
  }
  return model;
}

/**
 * What changing the model costs, when another one than that of the conversation would answer the next
 * message; undefined otherwise, and for an agent that is not a Codex one.
 */
export function modelWarning(
  selected: string,
  recorded: string | undefined,
  agent: Pick<AgentSummary, "provider" | "model"> | undefined,
): string | undefined {
  let warning: string | undefined;
  if (agent?.provider === AgentProvider.codex && agent.model !== undefined) {
    const next = requestedModel(selected) ?? agent.model;
    // A conversation that recorded no model used the default of the agent.
    const used = recorded ?? agent.model;
    if (next !== used) {
      warning = MODEL_CHANGE_WARNING;
    }
  }
  return warning;
}
