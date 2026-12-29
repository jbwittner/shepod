import { ChangesFailure, type ChangesFailureValue, log } from "@jbwittner/shepod-common";

import { describeError } from "../turns/describe-error.ts";

/** The changes cannot be read. It holds a reason of the contract, never the words of Git. */
export class ChangesError extends Error {
  readonly reason: ChangesFailureValue;

  /** An error for this reason. */
  constructor(reason: ChangesFailureValue) {
    super(reason);
    this.name = "ChangesError";
    this.reason = reason;
  }
}

/** Why a request about the changes fails with this error, which is logged when nothing foresaw it. */
export function changesFailureOf(error: unknown): ChangesFailureValue {
  let reason: ChangesFailureValue = ChangesFailure.unreadable;
  if (error instanceof ChangesError) {
    reason = error.reason;
  } else {
    // Without its message, which may name a file.
    log("error", "the changes could not be read", { error: describeError(error).name });
  }
  return reason;
}

/** Tells whether only the repository that was read is at fault: the others can still be. */
export function isOnlyUnreadable(error: unknown): boolean {
  return error instanceof ChangesError && error.reason === ChangesFailure.unreadable;
}
