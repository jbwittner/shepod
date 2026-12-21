/** Code given to an error that has none. */
const UNKNOWN_CODE = "unknown";

/** The code of a Postgres or network error (28P01, ECONNREFUSED…); "unknown" when it has none. */
export function errorCode(error: unknown): string {
  let code = UNKNOWN_CODE;
  const hasCode =
    typeof error === "object" && error !== null && "code" in error && error.code !== undefined;
  if (hasCode) {
    code = String(error.code);
  }
  return code;
}
