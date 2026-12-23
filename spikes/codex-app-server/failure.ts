import { z } from "zod";

/** Why no turn can succeed for now; only "login" means that the owner must log in again. */
export type StopReason = "login" | "blocked" | "network" | "server" | "usage limit" | "HTTP error";

/** The errors of Codex that tell it by their name alone. */
const LOGIN_ERROR = "unauthorized";
const SERVER_ERRORS = ["serverOverloaded", "internalServerError"];
const LIMIT_ERROR = /(?:LimitExceeded|BudgetExceeded)$/;

/** The errors of a connection, which hold the HTTP status when there is one. */
const NETWORK_ERRORS = [
  "httpConnectionFailed",
  "responseStreamConnectionFailed",
  "responseStreamDisconnected",
  "responseTooManyFailedAttempts",
];
const NetworkErrorSchema = z.partialRecord(
  z.enum(NETWORK_ERRORS),
  z.object({ httpStatusCode: z.number().nullable() }),
);

/** The HTTP statuses that tell it; a 403 may be a page that blocks this address, not the login. */
const LOGIN_STATUS = 401;
const BLOCKED_STATUS = 403;
const LIMIT_STATUS = 429;
const FIRST_SERVER_STATUS = 500;

/**
 * Tells from the `codexErrorInfo` of a turn whether the next ones would fail in the same way;
 * undefined when the error only concerns this turn.
 */
export function findStopReason(codexErrorInfo: unknown): StopReason | undefined {
  let reason: StopReason | undefined;
  const networkError = Object.values(NetworkErrorSchema.safeParse(codexErrorInfo).data ?? {})[0];
  if (networkError !== undefined) {
    const status = networkError.httpStatusCode;
    if (status === null) {
      reason = "network";
    } else if (status === LOGIN_STATUS) {
      reason = "login";
    } else if (status === BLOCKED_STATUS) {
      reason = "blocked";
    } else if (status === LIMIT_STATUS) {
      reason = "usage limit";
    } else if (status >= FIRST_SERVER_STATUS) {
      reason = "server";
    } else {
      reason = "HTTP error";
    }
  } else if (codexErrorInfo === LOGIN_ERROR) {
    reason = "login";
  } else if (typeof codexErrorInfo === "string") {
    if (LIMIT_ERROR.test(codexErrorInfo)) {
      reason = "usage limit";
    } else if (SERVER_ERRORS.includes(codexErrorInfo)) {
      reason = "server";
    }
  }
  return reason;
}
