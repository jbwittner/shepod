/** The delay before a new start after a failure, doubled at each one, and the longest one. */
const RESTART_DELAY_MS = 1_000;
const RESTART_DELAY_MAX_MS = 30_000;

/** Over which time the failures are counted, and how many are too many. */
const FAILURE_WINDOW_MS = 60_000;
const FAILURES_MAX = 3;

/** Counts the times that a process did not start or ended by itself, to start it less and less often. */
export class StartFailures {
  /** When the process failed, during the last minute. */
  #times: number[] = [];
  /** The failures since the process last answered. */
  #unanswered = 0;
  #areTooMany = false;

  /** True from the third failure in a minute, or in a row, until the process answers. */
  get areTooMany(): boolean {
    return this.#areTooMany;
  }

  /** Counts a failure now, and gives the delay before the next start, in milliseconds. */
  add(): number {
    const now = Date.now();
    this.#times = this.#times.filter((time) => now - time < FAILURE_WINDOW_MS);
    this.#times.push(now);
    this.#unanswered += 1;
    // In a row too: starts that each take 30 s to fail are never three in a minute.
    const count = Math.max(this.#times.length, this.#unanswered);
    if (count >= FAILURES_MAX) {
      this.#areTooMany = true;
    }
    return Math.min(RESTART_DELAY_MS * 2 ** (count - 1), RESTART_DELAY_MAX_MS);
  }

  /** The process answered. The failures of the last minute still count for the next delay. */
  clear(): void {
    this.#unanswered = 0;
    this.#areTooMany = false;
  }
}
