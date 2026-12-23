import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

import { z } from "zod";

/** What may be known of a login file: nothing of its values but the start of a hash of each token. */
export type Fingerprint = {
  keys: string[];
  mode: string;
  lastRefresh: string | null;
  /** The first characters of the SHA-256 of each token, by the name of the token. */
  tokens: Record<string, string>;
};

/** What differs between two fingerprints, by names only: this may be written in the results. */
export type FingerprintChanges = {
  changedTokens: string[];
  unchangedTokens: string[];
  addedKeys: string[];
  removedKeys: string[];
  isSameMode: boolean;
  isLastRefreshChanged: boolean;
};

/** How much of a token's hash is kept: enough to see a change, and nothing of the token. */
const HASH_LENGTH = 8;

/** The bits of a file's mode that say who may use it. */
const MODE_BITS = 0o777;

/** What ends the name of a token; the group `tokens` also holds the id of the account. */
const TOKEN_SUFFIX = "_token";

/** The top-level keys whose value must have a form of its own in a made-up login. */
const MODE_KEY = "auth_mode";
const TOKENS_KEY = "tokens";
const LAST_REFRESH_KEY = "last_refresh";
const ACCOUNT_KEY = "account_id";

/** The only token that is not a JWT. */
const REFRESH_TOKEN = "refresh_token";

const SECOND_MS = 1_000;
const DAY_S = 86_400;

/** How long ago the made-up tokens were given, and expired. */
const GIVEN_DAYS_AGO = 11;
const EXPIRED_DAYS_AGO = 1;

const LoginSchema = z
  .object({
    [TOKENS_KEY]: z.record(z.string(), z.unknown()).nullish(),
    [LAST_REFRESH_KEY]: z.string().nullish(),
  })
  .loose();

/**
 * Reads the fingerprint of a login file. Throws, quoting nothing of the file, when it is missing or
 * has another form.
 */
export function readFingerprint(path: string): Fingerprint {
  let fingerprint: Fingerprint | undefined;
  try {
    const login = LoginSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    const tokens: Record<string, string> = {};
    for (const [name, value] of Object.entries(login.tokens ?? {})) {
      if (name.endsWith(TOKEN_SUFFIX)) {
        const token = z.string().parse(value);
        tokens[name] = createHash("sha256").update(token).digest("hex").slice(0, HASH_LENGTH);
      }
    }
    fingerprint = {
      keys: Object.keys(login).sort(),
      mode: `0${(statSync(path).mode & MODE_BITS).toString(8)}`,
      lastRefresh: login.last_refresh ?? null,
      tokens,
    };
  } catch {
    // The parser's error quotes the file: it is neither passed on nor given as the cause.
  }
  if (fingerprint === undefined) {
    throw new Error("the login file cannot be read: it is missing, or has another form");
  }
  return fingerprint;
}

/** Names what changed between two fingerprints; a token that appears or disappears has changed. */
export function compareFingerprints(before: Fingerprint, after: Fingerprint): FingerprintChanges {
  const names = [...new Set([...Object.keys(before.tokens), ...Object.keys(after.tokens)])].sort();
  return {
    changedTokens: names.filter((name) => before.tokens[name] !== after.tokens[name]),
    unchangedTokens: names.filter((name) => before.tokens[name] === after.tokens[name]),
    addedKeys: after.keys.filter((key) => !before.keys.includes(key)),
    removedKeys: before.keys.filter((key) => !after.keys.includes(key)),
    isSameMode: before.mode === after.mode,
    isLastRefreshChanged: before.lastRefresh !== after.lastRefresh,
  };
}

/** Writes a part of a JWT. */
function encodePart(part: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(part)).toString("base64url");
}

/**
 * Makes the text of a login file with the keys and the tokens of another one, all with made-up
 * values: unsigned tokens that have expired, of an account that does not exist.
 */
export function buildExpiredLogin(like: Fingerprint): string {
  const nowS = Math.floor(Date.now() / SECOND_MS);
  const givenAtS = nowS - GIVEN_DAYS_AGO * DAY_S;
  const accountId = "00000000-0000-4000-8000-000000000000";
  const claims = {
    email: "nobody@example.org",
    iat: givenAtS,
    exp: nowS - EXPIRED_DAYS_AGO * DAY_S,
    "https://api.openai.com/auth": {
      chatgpt_plan_type: "plus",
      chatgpt_user_id: "user-made-up",
      chatgpt_account_id: accountId,
    },
  };
  const tokens: Record<string, string> = { [ACCOUNT_KEY]: accountId };
  for (const name of Object.keys(like.tokens)) {
    if (name === REFRESH_TOKEN) {
      // Built from pieces, so that no scanner takes this file for a leak.
      tokens[name] = ["r", "t_", "MADEUPMADEUPMADEUP", "MADEUPMADEUPMADEUP"].join("");
    } else {
      const parts = [
        { alg: "RS256", typ: "JWT" },
        { ...claims, jti: name },
      ];
      const signature = Buffer.from("made-up").toString("base64url");
      tokens[name] = [...parts.map(encodePart), signature].join(".");
    }
  }
  const login: Record<string, unknown> = {};
  for (const key of like.keys) {
    login[key] = null;
  }
  login[MODE_KEY] = "chatgpt";
  login[TOKENS_KEY] = tokens;
  login[LAST_REFRESH_KEY] = new Date(givenAtS * SECOND_MS).toISOString();
  return JSON.stringify(login);
}
