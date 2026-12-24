import { createHash } from "node:crypto";
import { type FSWatcher, mkdirSync, readFileSync, watch } from "node:fs";
import { join } from "node:path";

import { DIGEST_ALGORITHM, log } from "@jbwittner/shepod-common";
import { z } from "zod";

import { CODEX_FOLDER, CODEX_FOLDER_MODE, CODEX_LOGIN_FILE } from "../config/credentials.ts";
import { describeError } from "../turns/describe-error.ts";

/** Between two looks at the login: some volumes give no event. */
const LOGIN_LOOK_INTERVAL_MS = 5_000;

/** The end of the names under which the file holds a secret: `refresh_token`, `OPENAI_API_KEY`. */
const SECRET_NAME = /_(?:token|api_key)$/i;

/** The token whose expiry is read. */
const ACCESS_TOKEN = "access_token";

/** The field, beside the tokens, that names the workspace: it is no claim. */
const WORKSPACE_FIELD = "account_id";

const SECOND_MS = 1_000;

/** What is read in the login file: the tokens of ChatGPT, and at its root the other secrets. */
const LoginFileSchema = z.looseObject({ tokens: z.record(z.string(), z.unknown()).nullish() });

/** The only claim that is read in the access token. */
const ClaimsSchema = z.object({ exp: z.number().positive() });

/** A login of Codex. Nothing of it may be logged, not even `id`, which is a digest of its file. */
export type CodexLogin = {
  /** Changes whenever the file does. */
  id: string;
  /** The tokens of ChatGPT, and any other token or API key of the file. */
  tokens: string[];
  /** When the access token expires, in milliseconds as Date.now(); undefined when it does not say. */
  expiresAt: number | undefined;
  /** A digest that is the same for every login of one workspace; undefined when the file names none. */
  workspace: string | undefined;
};

/** Reads Codex's login in this home; undefined, and no word of it, when there is none that is whole. */
export function readLogin(home: string): CodexLogin | undefined {
  let login: CodexLogin | undefined;
  try {
    const content = readFileSync(join(home, CODEX_FOLDER, CODEX_LOGIN_FILE));
    const file = LoginFileSchema.parse(JSON.parse(content.toString()));
    const chatgptTokens = file.tokens ?? {};
    const tokens: string[] = [];
    for (const [name, value] of [...Object.entries(chatgptTokens), ...Object.entries(file)]) {
      if (SECRET_NAME.test(name) && typeof value === "string" && value !== "") {
        tokens.push(value);
      }
    }
    const workspace = chatgptTokens[WORKSPACE_FIELD];
    let workspaceDigest: string | undefined;
    if (typeof workspace === "string" && workspace !== "") {
      workspaceDigest = digestOf(workspace);
    }
    login = {
      id: digestOf(content),
      tokens,
      expiresAt: readExpiry(chatgptTokens[ACCESS_TOKEN]),
      workspace: workspaceDigest,
    };
  } catch {
    // The error quotes the file: nothing of it is passed on.
  }
  return login;
}

/** The digest of this content, in hexadecimal. */
function digestOf(content: string | Buffer): string {
  return createHash(DIGEST_ALGORITHM).update(content).digest("hex");
}

/** When this access token expires, in milliseconds; undefined when it is not a JWT that says it. */
function readExpiry(accessToken: unknown): number | undefined {
  let expiresAt: number | undefined;
  try {
    const payload = z.string().parse(accessToken).split(".")[1] ?? "";
    const claims = ClaimsSchema.parse(JSON.parse(Buffer.from(payload, "base64url").toString()));
    expiresAt = claims.exp * SECOND_MS;
  } catch {
    // The error quotes the token: nothing of it is passed on.
  }
  return expiresAt;
}

/**
 * Calls onChange each time the login changes, appears or disappears, until the returned function is
 * called. Call it before the first readLogin(), to miss nothing; throws when the disk refuses the folder.
 */
export function watchLogin(home: string, onChange: () => void): () => void {
  const folder = join(home, CODEX_FOLDER);
  mkdirSync(folder, { recursive: true, mode: CODEX_FOLDER_MODE });
  let isStopped = false;
  let folderWatch: FSWatcher | undefined;

  /** Says that only the regular looks are left. */
  function reportFailure(error: unknown): void {
    const { name } = describeError(error);
    log("warn", "the codex folder gives no event: its login is only looked at regularly", {
      error: name,
    });
  }

  try {
    // The folder and not the file: Codex replaces the file, and a replaced file gives no more event.
    folderWatch = watch(folder, (_event, name) => {
      const mayBeLogin = name === null || name === CODEX_LOGIN_FILE;
      if (mayBeLogin) {
        look();
      }
    });
    folderWatch.on("error", reportFailure);
  } catch (error: unknown) {
    reportFailure(error);
  }
  let lastId = readLogin(home)?.id;

  /** Compares the login with the last one seen; an event may still come once stopped. */
  function look(): void {
    if (!isStopped) {
      const id = readLogin(home)?.id;
      if (id !== lastId) {
        lastId = id;
        onChange();
      }
    }
  }

  const timer = setInterval(look, LOGIN_LOOK_INTERVAL_MS);
  return () => {
    isStopped = true;
    clearInterval(timer);
    folderWatch?.close();
  };
}
