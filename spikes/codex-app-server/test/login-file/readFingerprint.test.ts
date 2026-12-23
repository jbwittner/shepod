import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readFingerprint } from "../../login-file.ts";

/** Made-up values, which must appear nowhere. */
const ACCESS = "made-up-access-token";
const REFRESH = "made-up-refresh-token";
const ACCOUNT = "made-up-account";

/** The first 8 characters of the SHA-256 of a text. */
function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 8);
}

/** Gives the message of what the action throws; fails when it throws nothing. */
function readThrownMessage(action: () => unknown): string {
  let message: string | undefined;
  try {
    action();
  } catch (error) {
    message = String(error) + JSON.stringify(error, Object.getOwnPropertyNames(error));
  }
  if (message === undefined) {
    throw new Error("nothing was thrown");
  }
  return message;
}

describe("readFingerprint", () => {
  let folder: string;
  let file: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "login-file-"));
    file = join(folder, "auth.json");
  });

  afterEach(() => {
    rmSync(folder, { recursive: true });
  });

  it("gives the keys, the mode, the date and the start of the hash of each token", () => {
    const tokens = { access_token: ACCESS, refresh_token: REFRESH, account_id: ACCOUNT };
    const login = { tokens, auth_mode: "chatgpt", last_refresh: "2026-12-23T00:00:00Z" };
    writeFileSync(file, JSON.stringify(login));
    chmodSync(file, 0o600);

    const fingerprint = readFingerprint(file);

    expect(fingerprint).toEqual({
      keys: ["auth_mode", "last_refresh", "tokens"],
      mode: "0600",
      lastRefresh: "2026-12-23T00:00:00Z",
      tokens: { access_token: hash(ACCESS), refresh_token: hash(REFRESH) },
    });
    expect(JSON.stringify(fingerprint)).not.toMatch(/made-up/);
  });

  it("accepts a login without tokens nor date, as with an API key", () => {
    writeFileSync(file, JSON.stringify({ OPENAI_API_KEY: ACCESS, tokens: null }));
    chmodSync(file, 0o640);

    expect(readFingerprint(file)).toEqual({
      keys: ["OPENAI_API_KEY", "tokens"],
      mode: "0640",
      lastRefresh: null,
      tokens: {},
    });
  });

  it("quotes nothing of a file that is not JSON", () => {
    writeFileSync(file, `${ACCESS} {"refresh_token":"${REFRESH}`);

    const message = readThrownMessage(() => readFingerprint(file));

    expect(message).toContain("the login file cannot be read");
    expect(message).not.toMatch(/made|up-/);
  });

  it("quotes nothing of a file of another form", () => {
    writeFileSync(file, JSON.stringify({ tokens: { access_token: [ACCESS] }, last_refresh: 1 }));

    const message = readThrownMessage(() => readFingerprint(file));

    expect(message).toContain("the login file cannot be read");
    expect(message).not.toMatch(/made|up-/);
  });

  it("throws when there is no file", () => {
    expect(() => readFingerprint(file)).toThrow("the login file cannot be read");
  });
});
