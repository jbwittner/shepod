import { log } from "@jbwittner/shepod-common";

type LogLevel = "info" | "warn" | "error";

/** Logs the changes of a state, never the same state twice in a row: what is tried again stays silent. */
export class StateLog {
  /** The last line logged about each subject. */
  readonly #lines = new Map<string, string>();

  /** Logs the state of this subject, unless it is the one that was logged last. */
  report(
    subject: string,
    level: LogLevel,
    message: string,
    fields: Record<string, unknown> = {},
  ): void {
    const line = JSON.stringify([message, fields]);
    if (this.#lines.get(subject) !== line) {
      this.#lines.set(subject, line);
      log(level, message, fields);
    }
  }

  /** Logs that what was reported about this subject is over; says nothing when nothing was. */
  recover(subject: string, message: string): void {
    if (this.#lines.delete(subject)) {
      log("info", message);
    }
  }

  /** Lets the next state of this subject be logged, even if it is the same. */
  forget(subject: string): void {
    this.#lines.delete(subject);
  }
}
