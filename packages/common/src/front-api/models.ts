import { z } from "zod";

/**
 * The models the user may choose instead of the profile's, by full name. Each accepts every level of
 * `Effort`: the profile's level is kept, whatever the model.
 */
export const SELECTABLE_MODELS = [
  "claude-fable-5-2",
  "claude-opus-5-6",
  "claude-sonnet-5-6",
  "claude-haiku-5-5",
] as const;

/** A model chosen for a message. */
export const SelectableModelSchema = z.enum(SELECTABLE_MODELS);

export type SelectableModel = z.infer<typeof SelectableModelSchema>;
