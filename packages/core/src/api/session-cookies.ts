import { createHmac, timingSafeEqual } from "node:crypto";

/** Hash of the session signature and of the token comparison. */
export const DIGEST_ALGORITHM = "sha256";

/** Name of the cookie that keeps the front end signed in. */
export const SESSION_COOKIE_NAME = "shepod_session";

/** How long a session lasts after sign-in, in seconds: 30 days. */
export const SESSION_LIFETIME_SECONDS = 30 * 24 * 3600;

/** Milliseconds in a second. */
const MS_PER_SECOND = 1000;

/** Attributes of the session cookie: unreadable by scripts, HTTPS or localhost only, never sent cross-site. */
const COOKIE_ATTRIBUTES = "HttpOnly; Secure; SameSite=Strict; Path=/";

/** What separates the expiry from the signature in the cookie's value. */
const VALUE_SEPARATOR = ".";

/** What separates the cookies of a Cookie header. */
const COOKIE_SEPARATOR = ";";

/** What separates a cookie's name from its value. */
const NAME_VALUE_SEPARATOR = "=";

/** Prefix of the signed text, so that this signature means nothing elsewhere. */
const SIGNED_PREFIX = "shepod-session-v1:";

/** A session cookie's value: the expiry in seconds since the epoch, a dot, then its signature. */
const SESSION_VALUE_PATTERN = /^(\d{1,12})\.([A-Za-z0-9_-]+)$/;

/**
 * Session cookies signed with the front token: no session is kept on the server, so a restart signs
 * nobody out, and changing SHEPOD_FRONT_TOKEN signs everybody out.
 */
export class SessionCookies {
  readonly #key: string;
  readonly #now: () => number;

  /** Cookies signed with this front token, dated with this clock in milliseconds (Date.now by default). */
  constructor(frontToken: string, now: () => number = Date.now) {
    this.#key = frontToken;
    this.#now = now;
  }

  /** The Set-Cookie header of a new session, which expires SESSION_LIFETIME_SECONDS from now. */
  issue(): string {
    const expiresAt = Math.floor(this.#now() / MS_PER_SECOND) + SESSION_LIFETIME_SECONDS;
    const value = `${expiresAt}${VALUE_SEPARATOR}${this.#sign(expiresAt)}`;
    return `${SESSION_COOKIE_NAME}=${value}; ${COOKIE_ATTRIBUTES}; Max-Age=${SESSION_LIFETIME_SECONDS}`;
  }

  /** The Set-Cookie header that signs out: an empty session cookie that expires at once. */
  clear(): string {
    return `${SESSION_COOKIE_NAME}=; ${COOKIE_ATTRIBUTES}; Max-Age=0`;
  }

  /**
   * True when this Cookie header holds a session cookie issued with this front token and not expired;
   * false without a header, without the cookie, or with a malformed, forged or expired one.
   */
  isSignedIn(cookieHeader: string | undefined): boolean {
    let isSignedIn = false;
    const value = readCookie(cookieHeader, SESSION_COOKIE_NAME);
    const match = SESSION_VALUE_PATTERN.exec(value ?? "");
    if (match !== null) {
      const expiresAt = Number(match[1]);
      const givenSignature = Buffer.from(match[2] ?? "");
      const expectedSignature = Buffer.from(this.#sign(expiresAt));
      const isSameLength = givenSignature.length === expectedSignature.length;
      const isAuthentic = isSameLength && timingSafeEqual(givenSignature, expectedSignature);
      const isExpired = expiresAt * MS_PER_SECOND <= this.#now();
      isSignedIn = isAuthentic && !isExpired;
    }
    return isSignedIn;
  }

  /** The base64url HMAC-SHA256 of this expiry, keyed with the front token. */
  #sign(expiresAt: number): string {
    return createHmac(DIGEST_ALGORITHM, this.#key)
      .update(`${SIGNED_PREFIX}${expiresAt}`)
      .digest("base64url");
  }
}

/** The value of this cookie in a Cookie header; undefined without the header or the cookie. */
function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  let value: string | undefined;
  const pairs = (cookieHeader ?? "").split(COOKIE_SEPARATOR);
  for (const pair of pairs) {
    const separatorAt = pair.indexOf(NAME_VALUE_SEPARATOR);
    const isThisCookie = separatorAt > 0 && pair.slice(0, separatorAt).trim() === name;
    if (isThisCookie) {
      value = pair.slice(separatorAt + NAME_VALUE_SEPARATOR.length).trim();
    }
  }
  return value;
}
