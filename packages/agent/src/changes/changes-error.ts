import type { ChangesFailureValue } from "@jbwittner/shepod-common";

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
