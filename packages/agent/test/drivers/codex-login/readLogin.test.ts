import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readLogin } from "../../../src/drivers/codex-login.ts";
import {
  madeUpJwt,
  madeUpLogin,
  spyOnLogs,
  temporaryHome,
  writeCodexLogin,
} from "../../helpers.ts";

/** When the made-up access token expires: in seconds as its claim says it, then in milliseconds. */
const EXPIRY_S = 1_800_000_000;
const EXPIRY_MS = 1_800_000_000_000;

/** The log lines of the test. */
let lines: () => string[];

beforeEach(() => {
  lines = spyOnLogs();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("readLogin", () => {
  it("gives the three tokens, and when the access token expires", () => {
    const home = temporaryHome();
    const { accessToken, idToken, refreshToken, file } = madeUpLogin("first", EXPIRY_S);
    writeCodexLogin(home, file);
    const login = readLogin(home);
    expect(login?.tokens.toSorted()).toEqual([accessToken, idToken, refreshToken].toSorted());
    expect(login?.expiresAt).toBe(EXPIRY_MS);
  });

  it("gives an id that changes with the file only, and shows nothing of it", () => {
    const home = temporaryHome();
    const first = madeUpLogin("first", EXPIRY_S);
    writeCodexLogin(home, first.file);
    const id = readLogin(home)?.id;
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(readLogin(home)?.id).toBe(id);
    writeCodexLogin(home, madeUpLogin("second", EXPIRY_S).file);
    expect(readLogin(home)?.id).not.toBe(id);
  });

  it("gives an API key as a token, without an expiry", () => {
    const home = temporaryHome();
    const key = ["sk", "made-up", "0123456789"].join("-");
    writeCodexLogin(home, JSON.stringify({ OPENAI_API_KEY: key, tokens: null }));
    expect(readLogin(home)).toMatchObject({ tokens: [key], expiresAt: undefined });
  });

  it.each([
    ["has no expiry", madeUpJwt({ sub: "nobody" })],
    ["has an expiry that is not a number", madeUpJwt({ exp: "tomorrow" })],
    ["is not a JWT", "made-up-opaque-token"],
    ["has claims that cannot be read", "made.up.token"],
  ])("still gives an access token that %s", (_, token) => {
    const home = temporaryHome();
    writeCodexLogin(home, JSON.stringify({ tokens: { access_token: token } }));
    expect(readLogin(home)).toMatchObject({ tokens: [token], expiresAt: undefined });
  });

  it("still gives the other tokens when one has another form", () => {
    const home = temporaryHome();
    const tokens = { access_token: 12, id_token: "", refresh_token: "made-up-refresh" };
    writeCodexLogin(home, JSON.stringify({ tokens }));
    expect(readLogin(home)).toMatchObject({ tokens: ["made-up-refresh"], expiresAt: undefined });
  });

  it("tells the workspaces apart, and shows nothing of them", () => {
    const home = temporaryHome();
    const workspaces = ["workspace-one", "workspace-one", "workspace-two", null].map(
      (workspace, index) => {
        writeCodexLogin(home, madeUpLogin(`login ${String(index)}`, EXPIRY_S, workspace).file);
        return readLogin(home)?.workspace;
      },
    );
    expect(workspaces[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(workspaces[1]).toBe(workspaces[0]);
    expect(workspaces[2]).toMatch(/^[0-9a-f]{64}$/);
    expect(workspaces[2]).not.toBe(workspaces[0]);
    expect(workspaces[3]).toBeUndefined();
  });

  it("gives nothing of a file that is cut, and logs nothing", () => {
    const home = temporaryHome();
    const { file } = madeUpLogin("first", EXPIRY_S);
    writeCodexLogin(home, file.slice(0, -20));
    expect(readLogin(home)).toBeUndefined();
    expect(lines()).toEqual([]);
  });

  it.each(["", "null", '"text"', "[]"])("gives nothing of a file that holds %j", (content) => {
    const home = temporaryHome();
    writeCodexLogin(home, content);
    expect(readLogin(home)).toBeUndefined();
  });

  it("gives nothing without a file, or with one that cannot be read", () => {
    const home = temporaryHome();
    expect(readLogin(home)).toBeUndefined();
    chmodSync(writeCodexLogin(home, madeUpLogin("first", EXPIRY_S).file), 0);
    expect(readLogin(home)).toBeUndefined();
    const other = temporaryHome();
    mkdirSync(join(other, ".codex", "auth.json"), { recursive: true });
    expect(readLogin(other)).toBeUndefined();
  });
});
