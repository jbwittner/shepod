/** Name of the HTTP header that carries the core token, lowercase as Node gives header names. */
export const AUTHORIZATION_HEADER = "authorization";

/** Prefix of the Authorization header value that carries a core token. */
export const BEARER_PREFIX = "Bearer ";

/** Reads the token of an `Authorization: Bearer <token>` header, without surrounding spaces. */
export function readBearerToken(header: string | undefined): string | undefined {
  let token: string | undefined;

  const isBearerHeader = header?.startsWith(BEARER_PREFIX) === true;
  if (isBearerHeader) {
    const value = header.slice(BEARER_PREFIX.length).trim();
    // An empty token is no token: it must never match a missing or empty token file.
    if (value !== "") {
      token = value;
    }
  }

  return token;
}
