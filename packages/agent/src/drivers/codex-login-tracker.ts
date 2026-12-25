import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CODEX_FOLDER, CODEX_LOGIN_FILE } from "../config/credentials.ts";
import { type CodexLogin, readLogin, watchLogin } from "./codex-login.ts";

/** Written then deleted, to know whether the folder can be written. */
const WRITE_CHECK_FILE = "shepod-write-check";

/** More than a login takes: a full disk still accepts an empty file. */
const WRITE_CHECK_BYTES = 64 * 1024;

/** Follows the login of Codex on the disk, and remembers every token that it had. */
export class CodexLoginTracker {
  /** How many times the tokens changed; the caller sets it to 0 when it starts to count. */
  changeCount = 0;
  readonly #home: string;
  readonly #folder: string;
  #login: CodexLogin | undefined;
  #hasFile = false;
  #tokens: readonly string[] = [];
  #stopWatching: (() => void) | undefined;

  /** A tracker that reads nothing until watch() or read(). */
  constructor(home: string) {
    this.#home = home;
    this.#folder = join(home, CODEX_FOLDER);
  }

  /** The last login that could be read; undefined once its file is gone. */
  get login(): CodexLogin | undefined {
    return this.#login;
  }

  /** Whether the file of the login is there, even if it cannot be read. */
  get hasFile(): boolean {
    return this.#hasFile;
  }

  /** Every token seen so far; the same list while none is new. */
  get tokens(): readonly string[] {
    return this.#tokens;
  }

  /**
   * Reads the login, then again at each change, before onChange is called. A second call only
   * reads it; throws when the disk refuses the folder of Codex.
   */
  watch(onChange: () => void): void {
    if (this.#stopWatching === undefined) {
      // Before the first read, so that no change is missed.
      this.#stopWatching = watchLogin(this.#home, () => {
        this.read();
        onChange();
      });
    }
    this.read();
  }

  /** Stops following the login; what is known of it stays. */
  stop(): void {
    this.#stopWatching?.();
    this.#stopWatching = undefined;
  }

  /** Reads the login now. One that cannot be read is being written: the last one stays. */
  read(): void {
    const login = readLogin(this.#home);
    this.#hasFile = login !== undefined || existsSync(join(this.#folder, CODEX_LOGIN_FILE));
    const isBeingWritten = login === undefined && this.#hasFile;
    if (!isBeingWritten) {
      if (!isSameLogin(login, this.#login)) {
        this.changeCount += 1;
      }
      this.#login = login;
      const newTokens = (login?.tokens ?? []).filter((token) => !this.#tokens.includes(token));
      if (newTokens.length > 0) {
        this.#tokens = [...this.#tokens, ...newTokens];
      }
    }
  }

  /** How long the access token still lives by the clock, in milliseconds; without end when unknown. */
  timeLeft(): number {
    return (this.#login?.expiresAt ?? Number.POSITIVE_INFINITY) - Date.now();
  }

  /** Writes in the folder as much as a login takes; gives the error code when the disk refuses it. */
  tryWrite(): string | undefined {
    const path = join(this.#folder, WRITE_CHECK_FILE);
    let errorCode: string | undefined;
    try {
      rmSync(path, { force: true });
      writeFileSync(path, Buffer.alloc(WRITE_CHECK_BYTES, 1), { flag: "wx" });
    } catch (error: unknown) {
      errorCode = (error as NodeJS.ErrnoException).code ?? "unknown";
    }
    try {
      rmSync(path, { force: true });
    } catch {
      // The next call deletes it, or gives the reason.
    }
    return errorCode;
  }
}

/** Tells whether two logins have the same tokens: a file may be written again without a new login. */
export function isSameLogin(one: CodexLogin | undefined, other: CodexLogin | undefined): boolean {
  const tokens = one?.tokens ?? [];
  const haveSameTokens =
    tokens.length > 0 &&
    tokens.length === other?.tokens.length &&
    tokens.every((token, index) => token === other.tokens[index]);
  return one?.id === other?.id || haveSameTokens;
}

/**
 * Tells whether two logins are of one workspace; false when either does not say it. Two users of one
 * workspace are not told apart: that would take a claim of the token, and only its expiry is read.
 */
export function isSameWorkspace(
  one: CodexLogin | undefined,
  other: CodexLogin | undefined,
): boolean {
  return one?.workspace !== undefined && one.workspace === other?.workspace;
}
