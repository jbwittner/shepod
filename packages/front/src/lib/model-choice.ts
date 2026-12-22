import {
  SELECTABLE_MODELS,
  type SelectableModel,
  SelectableModelSchema,
} from "@jbwittner/shepod-common";

/** One choice of the message bar's selector. */
export type ModelOption = { value: string; label: string };

/** The value of the first choice: whatever model the profile names. */
export const PROFILE_MODEL = "";

/** The choices for an agent whose profile names this model: that one first; none without a profile. */
export function modelOptions(profileModel: string | undefined): ModelOption[] {
  const options: ModelOption[] = [];
  if (profileModel !== undefined) {
    options.push({ value: PROFILE_MODEL, label: `${profileModel} (profile)` });
    for (const model of SELECTABLE_MODELS) {
      if (model !== profileModel) {
        options.push({ value: model, label: model });
      }
    }
  }
  return options;
}

/**
 * The value to select: what the user picked on this page, or else what the conversation recorded.
 * The profile's when that is not a choice any more, so that the selector is never blank.
 */
export function selectedModel(
  picked: string | undefined,
  recorded: string | undefined,
  profileModel: string | undefined,
): string {
  const wanted = picked ?? recorded;
  const option = modelOptions(profileModel).find((one) => one.value === wanted);
  return option?.value ?? PROFILE_MODEL;
}

/** The model to send with a message for this selected value; undefined for the profile's. */
export function requestedModel(selected: string): SelectableModel | undefined {
  return SelectableModelSchema.safeParse(selected).data;
}
