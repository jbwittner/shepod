/** Wrong tokens that the core reads in one period, whoever sends them. */
const MAX_FAILURES = 10;

/** Length of a period, which starts with its first failure. */
const PERIOD_MS = 60_000;

/** Milliseconds in a second. */
const MS_PER_SECOND = 1000;

/**
 * Slows down who tries tokens one after the other. It counts for the whole core and not by address:
 * there is one owner, and behind a reverse proxy every request has the proxy's address.
 */
export class SignInLimit {
  readonly #now: () => number;
  #failures = 0;
  #periodEnd = 0;

  /** A limit dated with this clock in milliseconds; the default one ignores a change of the system's time. */
  constructor(now: () => number = (): number => performance.now()) {
    this.#now = now;
  }

  /** Counts a refused token, in a new period when the last one is over. */
  recordFailure(): void {
    const now = this.#now();
    if (now >= this.#periodEnd) {
      this.#failures = 0;
      this.#periodEnd = now + PERIOD_MS;
    }
    this.#failures += 1;
  }

  /** Seconds to wait before the core reads a token again, at least 1; undefined when it reads one now. */
  retryAfterSeconds(): number | undefined {
    let seconds: number | undefined;
    const remainingMs = this.#periodEnd - this.#now();
    if (this.#failures >= MAX_FAILURES && remainingMs > 0) {
      seconds = Math.ceil(remainingMs / MS_PER_SECOND);
    }
    return seconds;
  }
}
