import { rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { listForeignCredentials } from "../../../src/config/credentials.ts";
import {
  CODEX_SECRETS,
  SECRETS,
  temporaryHome,
  writeClaudeLogin,
  writeCodexLogin,
} from "../../helpers.ts";

const KEY_ITEM = "variable SHEPOD_OPENAI_API_KEY to remove: another provider's credential";
const LOGIN_ITEM = "file ~/.codex/auth.json to remove: a Codex login";
const CLAUDE_TOKEN_ITEM =
  "variable SHEPOD_CLAUDE_OAUTH_TOKEN to remove: another provider's credential";
const CLAUDE_LOGIN_ITEM = "file ~/.claude/.credentials.json to remove: a Claude Code login";
const CLAUDE_CONFIG_ITEM =
  "file $CLAUDE_CONFIG_DIR/.credentials.json to remove: a Claude Code login";
const CODEX_HOME_ITEM = "file $CODEX_HOME/auth.json to remove: a Codex login";

describe("listForeignCredentials", () => {
  it("is empty when the agent holds the credential of its provider only", () => {
    expect(listForeignCredentials("claude-code", SECRETS, temporaryHome(), {})).toEqual([]);
  });

  it("names the variable of an OpenAI key, never its value", () => {
    const secrets = { ...SECRETS, openaiKey: "sk-made-up" };
    expect(listForeignCredentials("claude-code", secrets, temporaryHome(), {})).toEqual([KEY_ITEM]);
  });

  it("names a Codex login left on the disk, until it is deleted", () => {
    const home = temporaryHome();
    const login = writeCodexLogin(home);
    expect(listForeignCredentials("claude-code", SECRETS, home, {})).toEqual([LOGIN_ITEM]);
    rmSync(login);
    expect(listForeignCredentials("claude-code", SECRETS, home, {})).toEqual([]);
  });

  it("names both", () => {
    const home = temporaryHome();
    writeCodexLogin(home);
    const secrets = { ...SECRETS, openaiKey: "sk-made-up" };
    expect(listForeignCredentials("claude-code", secrets, home, {})).toEqual([
      KEY_ITEM,
      LOGIN_ITEM,
    ]);
  });

  it("leaves its login to a Codex agent", () => {
    const home = temporaryHome();
    writeCodexLogin(home);
    expect(listForeignCredentials("codex", CODEX_SECRETS, home, {})).toEqual([]);
  });

  it("names a Codex login left in CODEX_HOME, until it is deleted", () => {
    const home = temporaryHome();
    const login = writeCodexLogin(temporaryHome());
    const codexHome = dirname(login);
    expect(listForeignCredentials("claude-code", SECRETS, home, { codexHome })).toEqual([
      CODEX_HOME_ITEM,
    ]);
    rmSync(login);
    expect(listForeignCredentials("claude-code", SECRETS, home, { codexHome })).toEqual([]);
  });

  it("names both logins when CODEX_HOME holds another one", () => {
    const home = temporaryHome();
    writeCodexLogin(home);
    const codexHome = dirname(writeCodexLogin(temporaryHome()));
    expect(listForeignCredentials("claude-code", SECRETS, home, { codexHome })).toEqual([
      LOGIN_ITEM,
      CODEX_HOME_ITEM,
    ]);
  });

  it("names once a login that CODEX_HOME finds in the home folder, even through a link", () => {
    const home = temporaryHome();
    const codexHome = dirname(writeCodexLogin(home));
    const link = join(home, "link");
    symlinkSync(codexHome, link);
    for (const sameFolder of [codexHome, `${codexHome}/`, link]) {
      expect(
        listForeignCredentials("claude-code", SECRETS, home, { codexHome: sameFolder }),
      ).toEqual([LOGIN_ITEM]);
    }
  });

  it("leaves the login of CODEX_HOME to a Codex agent", () => {
    const codexHome = dirname(writeCodexLogin(temporaryHome()));
    expect(listForeignCredentials("codex", CODEX_SECRETS, temporaryHome(), { codexHome })).toEqual(
      [],
    );
  });

  it("names the Claude token of a Codex agent, never its value", () => {
    const secrets = { ...CODEX_SECRETS, claudeToken: "sk-made-up" };
    expect(listForeignCredentials("codex", secrets, temporaryHome(), {})).toEqual([
      CLAUDE_TOKEN_ITEM,
    ]);
  });

  it("names a Claude Code login on the disk of a Codex agent, until it is deleted", () => {
    const home = temporaryHome();
    const login = writeClaudeLogin(home);
    expect(listForeignCredentials("codex", CODEX_SECRETS, home, {})).toEqual([CLAUDE_LOGIN_ITEM]);
    rmSync(login);
    expect(listForeignCredentials("codex", CODEX_SECRETS, home, {})).toEqual([]);
  });

  it("names everything that a Codex agent must not hold, the OpenAI key too", () => {
    const home = temporaryHome();
    writeClaudeLogin(home);
    const secrets = { ...SECRETS, openaiKey: "sk-made-up" };
    expect(listForeignCredentials("codex", secrets, home, {})).toEqual([
      KEY_ITEM,
      CLAUDE_TOKEN_ITEM,
      CLAUDE_LOGIN_ITEM,
    ]);
  });

  it("leaves its own login to a Claude Code agent", () => {
    const home = temporaryHome();
    writeClaudeLogin(home);
    expect(listForeignCredentials("claude-code", SECRETS, home, {})).toEqual([]);
  });

  it("names both logins of a Codex agent when CLAUDE_CONFIG_DIR holds another one", () => {
    const home = temporaryHome();
    writeClaudeLogin(home);
    const claudeConfigDir = dirname(writeClaudeLogin(temporaryHome()));
    expect(listForeignCredentials("codex", CODEX_SECRETS, home, { claudeConfigDir })).toEqual([
      CLAUDE_LOGIN_ITEM,
      CLAUDE_CONFIG_ITEM,
    ]);
  });

  it("names once a login that CLAUDE_CONFIG_DIR finds in the home folder", () => {
    const home = temporaryHome();
    const claudeConfigDir = dirname(writeClaudeLogin(home));
    expect(listForeignCredentials("codex", CODEX_SECRETS, home, { claudeConfigDir })).toEqual([
      CLAUDE_LOGIN_ITEM,
    ]);
  });

  it("leaves the login of CLAUDE_CONFIG_DIR to a Claude Code agent", () => {
    const claudeConfigDir = dirname(writeClaudeLogin(temporaryHome()));
    expect(
      listForeignCredentials("claude-code", SECRETS, temporaryHome(), { claudeConfigDir }),
    ).toEqual([]);
  });
});
