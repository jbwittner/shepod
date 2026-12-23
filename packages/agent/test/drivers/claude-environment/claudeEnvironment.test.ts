import { describe, expect, it } from "vitest";

import { claudeEnvironment } from "../../../src/drivers/claude-environment.ts";

/** What is always added: the token, and no work in the background. */
const ADDED = { CLAUDE_CODE_OAUTH_TOKEN: "token", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" };

describe("claudeEnvironment", () => {
  it("keeps the environment and adds its own variables, without changing the one it was given", () => {
    const environment = {
      PATH: "/bin",
      HOME: "/home/node",
      CLAUDE_CONFIG_DIR: "/config",
      HTTPS_PROXY: "http://proxy",
    };
    expect(claudeEnvironment(environment, "token")).toEqual({
      ...environment,
      ...ADDED,
    });
    expect(environment).not.toHaveProperty("CLAUDE_CODE_OAUTH_TOKEN");
  });

  it("replaces an inherited token", () => {
    const environment = { CLAUDE_CODE_OAUTH_TOKEN: "other" };
    expect(claudeEnvironment(environment, "token")).toEqual(ADDED);
  });

  it.each(["0", "", "false"])("turns background work off, though it was given as %j", (value) => {
    const environment = { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: value };
    expect(claudeEnvironment(environment, "token")).toEqual(ADDED);
  });

  it.each([
    "SHEPOD_CORE_TOKEN",
    "SHEPOD_CLAUDE_OAUTH_TOKEN",
    "SHEPOD_AGENT_NAME",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_CUSTOM_HEADERS",
    "ANTHROPIC_PROFILE",
    "ANTHROPIC_UNIX_SOCKET",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
    "CLAUDE_CODE_OAUTH_REFRESH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
    "CLAUDE_CODE_HOST_CREDS_FILE",
    "CLAUDE_CODE_API_BASE_URL",
    "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR",
    "CLAUDE_CODE_CUSTOM_OAUTH_URL",
    "CLAUDE_CODE_GATEWAY_TOKEN_FILE_DESCRIPTOR",
    "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
    "CLAUDE_CODE_SESSION_ACCESS_TOKEN",
    "CLAUDE_CODE_SIMPLE",
    "OPENAI_API_KEY",
    "CODEX_API_KEY",
    "CODEX_ACCESS_TOKEN",
  ])("does not pass %s on", (name) => {
    expect(claudeEnvironment({ PATH: "/bin", [name]: "x" }, "token")).toEqual({
      PATH: "/bin",
      ...ADDED,
    });
  });

  it.each(["ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "CLAUDE_CODE_MAX_OUTPUT_TOKENS"])(
    "passes %s on, which changes neither the address nor the account",
    (name) => {
      expect(claudeEnvironment({ [name]: "x" }, "token")).toHaveProperty(name, "x");
    },
  );
});
