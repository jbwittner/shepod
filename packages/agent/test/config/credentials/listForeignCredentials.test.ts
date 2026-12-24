import { rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { listForeignCredentials } from "../../../src/config/credentials.ts";
import { SECRETS, temporaryHome, writeCodexLogin } from "../../helpers.ts";

const KEY_ITEM = "variable SHEPOD_OPENAI_API_KEY to remove: another provider's credential";
const LOGIN_ITEM = "file ~/.codex/auth.json to remove: a Codex login";
const CODEX_HOME_ITEM = "file $CODEX_HOME/auth.json to remove: a Codex login";

describe("listForeignCredentials", () => {
  it("is empty when the agent holds the credential of its provider only", () => {
    expect(listForeignCredentials("claude-code", SECRETS, temporaryHome(), undefined)).toEqual([]);
  });

  it("names the variable of an OpenAI key, never its value", () => {
    const secrets = { ...SECRETS, openaiKey: "sk-made-up" };
    expect(listForeignCredentials("claude-code", secrets, temporaryHome(), undefined)).toEqual([
      KEY_ITEM,
    ]);
  });

  it("names a Codex login left on the disk, until it is deleted", () => {
    const home = temporaryHome();
    const login = writeCodexLogin(home);
    expect(listForeignCredentials("claude-code", SECRETS, home, undefined)).toEqual([LOGIN_ITEM]);
    rmSync(login);
    expect(listForeignCredentials("claude-code", SECRETS, home, undefined)).toEqual([]);
  });

  it("names both", () => {
    const home = temporaryHome();
    writeCodexLogin(home);
    const secrets = { ...SECRETS, openaiKey: "sk-made-up" };
    expect(listForeignCredentials("claude-code", secrets, home, undefined)).toEqual([
      KEY_ITEM,
      LOGIN_ITEM,
    ]);
  });

  it("leaves its login to a Codex agent", () => {
    const home = temporaryHome();
    writeCodexLogin(home);
    expect(listForeignCredentials("codex", SECRETS, home, undefined)).toEqual([]);
  });

  it("names a Codex login left in CODEX_HOME, until it is deleted", () => {
    const home = temporaryHome();
    const login = writeCodexLogin(temporaryHome());
    const codexHome = dirname(login);
    expect(listForeignCredentials("claude-code", SECRETS, home, codexHome)).toEqual([
      CODEX_HOME_ITEM,
    ]);
    rmSync(login);
    expect(listForeignCredentials("claude-code", SECRETS, home, codexHome)).toEqual([]);
  });

  it("names both logins when CODEX_HOME holds another one", () => {
    const home = temporaryHome();
    writeCodexLogin(home);
    const codexHome = dirname(writeCodexLogin(temporaryHome()));
    expect(listForeignCredentials("claude-code", SECRETS, home, codexHome)).toEqual([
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
      expect(listForeignCredentials("claude-code", SECRETS, home, sameFolder)).toEqual([
        LOGIN_ITEM,
      ]);
    }
  });

  it("leaves the login of CODEX_HOME to a Codex agent", () => {
    const codexHome = dirname(writeCodexLogin(temporaryHome()));
    expect(listForeignCredentials("codex", SECRETS, temporaryHome(), codexHome)).toEqual([]);
  });
});
