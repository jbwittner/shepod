/** The variable from which Claude Code reads a subscription's token. */
const CLAUDE_TOKEN_VARIABLE = "CLAUDE_CODE_OAUTH_TOKEN";

/**
 * The variable that keeps Claude Code's sub-agents and commands in the foreground: the turn ends with
 * Claude's first result, and its process soon after, so work left in the background would be lost.
 */
const NO_BACKGROUND_VARIABLE = "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS";

/** The value that turns on a variable of Claude Code. */
const TURNED_ON = "1";

/**
 * Starts of the names that are not passed on: Shepod's own, and those that would change the account
 * or send the token to another address (another credential, address, provider or host application).
 */
const REMOVED_PREFIXES = [
  "SHEPOD_",
  "ANTHROPIC_",
  "CLAUDE_CODE_USE_",
  "CLAUDE_CODE_OAUTH_",
  "CLAUDE_CODE_HOST_",
];

/** Other names that are not passed on, for the same reason unless said. */
const REMOVED_NAMES = [
  "CLAUDE_CODE_API_BASE_URL",
  "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR",
  "CLAUDE_CODE_CUSTOM_OAUTH_URL",
  "CLAUDE_CODE_GATEWAY_TOKEN_FILE_DESCRIPTOR",
  "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
  "CLAUDE_CODE_SESSION_ACCESS_TOKEN",
  // Its minimal mode does not read the token.
  "CLAUDE_CODE_SIMPLE",
  // Another provider's credentials, which Claude's commands could read.
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "CODEX_ACCESS_TOKEN",
];

/** Names that only choose a model, such as ANTHROPIC_MODEL: they are passed on. */
const MODEL_VARIABLE = /^ANTHROPIC_(\w+_)?MODEL(_|$)/;

/**
 * The environment of Claude's process: this one, with the token as its only credential, and with
 * background work off whatever this environment says.
 */
export function claudeEnvironment(
  environment: NodeJS.ProcessEnv,
  token: string,
): NodeJS.ProcessEnv {
  const kept: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(environment)) {
    const isRemoved =
      REMOVED_NAMES.includes(name) || REMOVED_PREFIXES.some((prefix) => name.startsWith(prefix));
    if (!isRemoved || MODEL_VARIABLE.test(name)) {
      kept[name] = value;
    }
  }
  kept[CLAUDE_TOKEN_VARIABLE] = token;
  kept[NO_BACKGROUND_VARIABLE] = TURNED_ON;
  return kept;
}
