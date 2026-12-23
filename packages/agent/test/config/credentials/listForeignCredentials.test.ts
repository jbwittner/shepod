import { rmSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { listForeignCredentials } from "../../../src/config/credentials.ts";
import { SECRETS, temporaryHome, writeCodexLogin } from "../../helpers.ts";

const KEY_ITEM = "variable SHEPOD_OPENAI_API_KEY to remove: another provider's credential";
const LOGIN_ITEM = "file ~/.codex/auth.json to remove: a Codex login";

describe("listForeignCredentials", () => {
  it("is empty when the agent holds the credential of its provider only", () => {
    expect(listForeignCredentials("claude-code", SECRETS, temporaryHome())).toEqual([]);
  });

  it("names the variable of an OpenAI key, never its value", () => {
    const secrets = { ...SECRETS, openaiKey: "sk-made-up" };
    expect(listForeignCredentials("claude-code", secrets, temporaryHome())).toEqual([KEY_ITEM]);
  });

  it("names a Codex login left on the disk, until it is deleted", () => {
    const home = temporaryHome();
    const login = writeCodexLogin(home);
    expect(listForeignCredentials("claude-code", SECRETS, home)).toEqual([LOGIN_ITEM]);
    rmSync(login);
    expect(listForeignCredentials("claude-code", SECRETS, home)).toEqual([]);
  });

  it("names both", () => {
    const home = temporaryHome();
    writeCodexLogin(home);
    const secrets = { ...SECRETS, openaiKey: "sk-made-up" };
    expect(listForeignCredentials("claude-code", secrets, home)).toEqual([KEY_ITEM, LOGIN_ITEM]);
  });

  it("leaves its login to a Codex agent", () => {
    const home = temporaryHome();
    writeCodexLogin(home);
    expect(listForeignCredentials("codex", SECRETS, home)).toEqual([]);
  });
});
