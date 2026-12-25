import { chmodSync, rmSync } from "node:fs";
import { dirname } from "node:path";

import { HelloSchema } from "@jbwittner/shepod-common";
import { describe, expect, it } from "vitest";

import { readConfig } from "../../../src/config/config.ts";
import { listMissingRequirements } from "../../../src/config/requirements.ts";
import type { AgentSecrets } from "../../../src/config/secrets.ts";
import {
  CODEX_SECRETS,
  DEMO_HELLO,
  SECRETS,
  temporaryHome,
  writeClaudeLogin,
  writeCodexLogin,
} from "../../helpers.ts";

const PROVIDER_ITEM = "variable SHEPOD_PROVIDER: must be claude-code or codex";
const MODEL_ITEM = "variable SHEPOD_MODEL: a full name, such as claude-opus-5-6";
const CODEX_MODEL_ITEM = "variable SHEPOD_MODEL: a full name, such as gpt-6.3-astra";
const CODEX_HOME_ITEM = "variable CODEX_HOME to remove: the login must stay in ~/.codex";
const CLAUDE_CONFIG_ITEM =
  "file $CLAUDE_CONFIG_DIR/.credentials.json to remove: a Claude Code login";
const CLAUDE_TOKEN_ITEM = "variable SHEPOD_CLAUDE_OAUTH_TOKEN";

/** The secrets of an agent that holds another provider's credential instead of its own. */
const WRONG_SECRETS: AgentSecrets = {
  ...SECRETS,
  claudeToken: undefined,
  openaiKey: "sk-made-up",
};

/** What the session of Codex misses in these tests. */
const SESSION_ITEM = 'ChatGPT login: run "codex login --device-auth" in this agent';

/** What an agent with these variables misses, with everything else right unless given. */
function missingWith(
  variables: NodeJS.ProcessEnv,
  secrets: AgentSecrets = SECRETS,
  home: string = temporaryHome(),
): string[] {
  const config = readConfig({
    SHEPOD_AGENT_NAME: "demo",
    SHEPOD_PROVIDER: "claude-code",
    SHEPOD_MODEL: "claude-opus-5-6",
    ...variables,
  });
  return listMissingRequirements(config, secrets, home, []);
}

/** The same for a Codex agent, with what its session misses. */
function missingWithCodex(
  variables: NodeJS.ProcessEnv,
  secrets: AgentSecrets = CODEX_SECRETS,
  home: string = temporaryHome(),
  driverMissing: string[] = [],
): string[] {
  const config = readConfig({
    SHEPOD_AGENT_NAME: "demo",
    SHEPOD_PROVIDER: "codex",
    SHEPOD_MODEL: "gpt-6.3-astra",
    ...variables,
  });
  return listMissingRequirements(config, secrets, home, driverMissing);
}

describe("listMissingRequirements", () => {
  it("is empty with a provider, its model, its credential only and a writable home", () => {
    expect(missingWith({})).toEqual([]);
  });

  it("lists the missing tokens and an unwritable home", () => {
    const home = temporaryHome();
    chmodSync(home, 0o500);
    const secrets = { ...SECRETS, coreToken: undefined, claudeToken: undefined };
    expect(missingWith({}, secrets, home)).toEqual([
      "variable SHEPOD_CORE_TOKEN",
      CLAUDE_TOKEN_ITEM,
      `writable home ${home}`,
    ]);
  });

  it("names only the token that is missing", () => {
    expect(missingWith({}, { ...SECRETS, claudeToken: undefined })).toEqual([CLAUDE_TOKEN_ITEM]);
  });

  it.each([undefined, "claude", "openai"])(
    "says what the provider must be when it is %s, and nothing about the credentials",
    (provider) => {
      const home = temporaryHome();
      writeCodexLogin(home);
      expect(missingWith({ SHEPOD_PROVIDER: provider }, WRONG_SECRETS, home)).toEqual([
        PROVIDER_ITEM,
      ]);
    },
  );

  it.each([undefined, "opus", "gpt-5.5"])("asks for a full name when the model is %s", (model) => {
    expect(missingWith({ SHEPOD_MODEL: model })).toEqual([MODEL_ITEM]);
  });

  it("names both variables of an agent updated without them, the provider first", () => {
    const variables = { SHEPOD_PROVIDER: undefined, SHEPOD_MODEL: undefined };
    expect(missingWith(variables)).toEqual([PROVIDER_ITEM, MODEL_ITEM]);
  });

  it("names what to remove: an OpenAI key, and a Codex login until it is deleted", () => {
    const home = temporaryHome();
    const login = writeCodexLogin(home);
    const secrets = { ...SECRETS, openaiKey: "sk-made-up" };
    const keyItem = "variable SHEPOD_OPENAI_API_KEY to remove: another provider's credential";
    expect(missingWith({}, secrets, home)).toEqual([
      keyItem,
      "file ~/.codex/auth.json to remove: a Codex login",
    ]);
    rmSync(login);
    expect(missingWith({}, secrets, home)).toEqual([keyItem]);
  });

  it("names a Codex login in the folder that CODEX_HOME gives, until it is deleted", () => {
    const login = writeCodexLogin(temporaryHome());
    const variables = { CODEX_HOME: dirname(login) };
    expect(missingWith(variables)).toEqual(["file $CODEX_HOME/auth.json to remove: a Codex login"]);
    rmSync(login);
    expect(missingWith(variables)).toEqual([]);
  });

  it("never quotes a value, such as a token given in the wrong variable", () => {
    const token = "sk-ant-oat01-made-up";
    const variables = { SHEPOD_PROVIDER: token, SHEPOD_MODEL: token };
    const secrets = { ...SECRETS, openaiKey: token };
    const items = [
      ...missingWith(variables, secrets),
      ...missingWith({ SHEPOD_MODEL: token }, secrets),
    ];
    expect(items).toContain(PROVIDER_ITEM);
    expect(items).toContain(MODEL_ITEM);
    expect(items.join()).not.toContain(token);
  });

  it("says what the address of the core must be when it is wrong, without quoting it", () => {
    expect(missingWith({ SHEPOD_CORE_URL: "core:8081" })).toEqual([
      "variable SHEPOD_CORE_URL: a WebSocket address, such as ws://core:8081",
    ]);
  });

  it("says what to correct when the time of a question is wrong", () => {
    expect(missingWith({ SHEPOD_QUESTION_TIMEOUT: "5m" })).toEqual([
      "variable SHEPOD_QUESTION_TIMEOUT: 30 to 86400 seconds, 0 or never",
    ]);
  });

  it("gives items that the contract accepts in full", () => {
    const home = temporaryHome();
    writeCodexLogin(home);
    const missing = [
      ...missingWith({ SHEPOD_PROVIDER: "", SHEPOD_MODEL: "", SHEPOD_QUESTION_TIMEOUT: "5m" }),
      ...missingWith({}, WRONG_SECRETS, home),
    ];
    expect(HelloSchema.parse({ ...DEMO_HELLO, missing }).missing).toEqual(missing);
  });

  it("gives items that the contract accepts in full for a Codex agent that lacks everything", () => {
    const home = temporaryHome();
    writeClaudeLogin(home);
    const variables = {
      CODEX_HOME: "/elsewhere",
      CLAUDE_CONFIG_DIR: dirname(writeClaudeLogin(temporaryHome())),
      SHEPOD_MODEL: "",
      SHEPOD_QUESTION_TIMEOUT: "5m",
    };
    const secrets = { ...WRONG_SECRETS, coreToken: undefined, claudeToken: "sk-made-up" };
    const missing = missingWithCodex(variables, secrets, home, [SESSION_ITEM]);
    expect(missing).toHaveLength(9);
    expect(HelloSchema.parse({ ...DEMO_HELLO, missing }).missing).toEqual(missing);
  });

  it("accepts an agent that never asks, and one that waits without a limit", () => {
    expect(missingWith({ SHEPOD_QUESTION_TIMEOUT: "0" })).toEqual([]);
    expect(missingWith({ SHEPOD_QUESTION_TIMEOUT: "never" })).toEqual([]);
  });

  describe("for a Codex agent", () => {
    it("is empty with its login and no Claude token", () => {
      const home = temporaryHome();
      writeCodexLogin(home);
      expect(missingWithCodex({}, CODEX_SECRETS, home)).toEqual([]);
    });

    it("gives what its session misses, and nothing about the Claude token", () => {
      expect(missingWithCodex({}, CODEX_SECRETS, temporaryHome(), [SESSION_ITEM])).toEqual([
        SESSION_ITEM,
      ]);
    });

    it("asks to remove a Claude token", () => {
      expect(missingWithCodex({}, SECRETS)).toEqual([
        "variable SHEPOD_CLAUDE_OAUTH_TOKEN to remove: another provider's credential",
      ]);
    });

    it("asks to remove a Claude Code login, until it is deleted", () => {
      const home = temporaryHome();
      const login = writeClaudeLogin(home);
      expect(missingWithCodex({}, CODEX_SECRETS, home)).toEqual([
        "file ~/.claude/.credentials.json to remove: a Claude Code login",
      ]);
      rmSync(login);
      expect(missingWithCodex({}, CODEX_SECRETS, home)).toEqual([]);
    });

    it("names a Claude Code login in the folder that CLAUDE_CONFIG_DIR gives", () => {
      const variables = { CLAUDE_CONFIG_DIR: dirname(writeClaudeLogin(temporaryHome())) };
      expect(missingWithCodex(variables)).toEqual([CLAUDE_CONFIG_ITEM]);
    });

    it("asks to remove CODEX_HOME, which codex login would follow", () => {
      expect(missingWithCodex({ CODEX_HOME: "/elsewhere" })).toEqual([CODEX_HOME_ITEM]);
    });

    it("takes an empty CODEX_HOME for none, as the dev script leaves it", () => {
      expect(missingWithCodex({ CODEX_HOME: "" })).toEqual([]);
    });

    it.each([undefined, "claude-opus-5-6"])(
      "asks for a full name of its own models when the model is %s",
      (model) => {
        expect(missingWithCodex({ SHEPOD_MODEL: model })).toEqual([CODEX_MODEL_ITEM]);
      },
    );
  });
});
