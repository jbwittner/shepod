import { z } from "zod";

/**
 * The models that every Claude Code agent offers, by full name. Each accepts every level of `Effort`:
 * the profile's level is kept, whatever the model.
 */
export const CLAUDE_CODE_MODELS = [
  "claude-fable-5-2",
  "claude-opus-5-6",
  "claude-sonnet-5-6",
  "claude-haiku-5-5",
] as const;

/** The same list, under the name that the front end's selector reads. */
export const SELECTABLE_MODELS = CLAUDE_CODE_MODELS;

/** A model chosen for a message. */
export const SelectableModelSchema = z.enum(SELECTABLE_MODELS);

export type SelectableModel = z.infer<typeof SelectableModelSchema>;
