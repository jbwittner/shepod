/** Lets only a few transfers of files run at once, since each holds its file in memory; the rest waits its turn. */
export class TransferLimit {
  #free: number;
  /** What starts each piece of work that waits, the oldest first. */
  readonly #waiting: (() => void)[] = [];

  /** A limit of this many transfers. */
  constructor(max: number) {
    this.#free = max;
  }

  /** Runs this work once there is room for it, and gives what it gives. */
  async run<Result>(work: () => Promise<Result>): Promise<Result> {
    if (this.#free > 0) {
      this.#free -= 1;
    } else {
      await new Promise<void>((resolve) => {
        this.#waiting.push(resolve);
      });
    }
    let result: Result;
    try {
      result = await work();
    } finally {
      const startNext = this.#waiting.shift();
      if (startNext === undefined) {
        this.#free += 1;
      } else {
        // Its place goes straight to the next one.
        startNext();
      }
    }
    return result;
  }
}
