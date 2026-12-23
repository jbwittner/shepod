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
