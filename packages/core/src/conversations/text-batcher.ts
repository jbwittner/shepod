import { EVENT_TEXT_MAX_LENGTH } from "@jbwittner/shepod-common";

/** Delay during which the pieces of an answer are joined, counted from the first one. */
const TEXT_BATCH_DELAY_MS = 100;

/** How much longer a text that ends with half a character waits for the other half. */
const HALF_CHARACTER_DELAY_MS = 1000;

/** The first half of an emoji pair at the end of a text, whose second half may still come. */
const HALF_CHARACTER_AT_END = /[\uD800-\uDBFF]$/;

/**
 * Joins the small pieces of text of an answer, so that the core writes one event per 100 ms and not one
 * per piece. A piece is never cut: a stored text ends where one of the agent's events ends.
 */
export class TextBatcher {
  readonly #onText: (text: string, sequence: number) => void;
  #waiting = "";
  /** The number of the last piece that waits. */
  #lastSequence = 0;
  #timer: NodeJS.Timeout | undefined;
  /** True while the text only waits for the other half of its last character. */
  #isWaitingForHalf = false;

  /** A batcher that gives the joined text to this function, with the number of its last piece. */
  constructor(onText: (text: string, sequence: number) => void) {
    this.#onText = onText;
  }

  /** Adds a piece, given with the others at the end of the delay, by flush(), or once they fill an event. */
  add(text: string, sequence: number): void {
    const isTooLong = this.#waiting.length + text.length > EVENT_TEXT_MAX_LENGTH;
    if (isTooLong) {
      this.flush();
    } else if (this.#isWaitingForHalf) {
      // The other half may be there: back to the short delay.
      this.#stopDelay();
    }
    this.#waiting += text;
    this.#lastSequence = sequence;
    const isEventFull = this.#waiting.length >= EVENT_TEXT_MAX_LENGTH;
    if (isEventFull && !this.#endsWithHalf()) {
      // So that a flood of text is counted among the events that wait to be written.
      this.flush();
    } else if (this.#waiting !== "" && this.#timer === undefined) {
      this.#timer = setTimeout(() => {
        this.#onDelayEnd();
      }, TEXT_BATCH_DELAY_MS);
    }
  }

  /** Gives the waiting text now: something else happened, which must come after it. */
  flush(): void {
    const text = this.#waiting;
    this.discard();
    if (text !== "") {
      this.#onText(text, this.#lastSequence);
    }
  }

  /** Forgets the waiting text and stops the delay. */
  discard(): void {
    this.#stopDelay();
    this.#waiting = "";
  }

  /** Gives the waiting text, or waits a little more, for once, when its last character is not whole. */
  #onDelayEnd(): void {
    if (this.#endsWithHalf()) {
      this.#isWaitingForHalf = true;
      this.#timer = setTimeout(() => {
        // Not for ever: the agent may itself wait for this text to be stored.
        this.flush();
      }, HALF_CHARACTER_DELAY_MS);
    } else {
      this.flush();
    }
  }

  /** Stops the delay that runs, if any. */
  #stopDelay(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#isWaitingForHalf = false;
  }

  /** Whether the waiting text ends with the first half of a character. */
  #endsWithHalf(): boolean {
    return HALF_CHARACTER_AT_END.test(this.#waiting);
  }
}
