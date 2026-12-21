import { EVENT_TEXT_MAX_LENGTH } from "@jbwittner/shepod-common";

import { cutText } from "./cut-text.ts";

/** Delay during which the pieces of an answer are joined, counted from the first one. */
const TEXT_BATCH_DELAY_MS = 100;

/** The first half of an emoji pair at the end of a text, whose second half may still come. */
const HALF_CHARACTER_AT_END = /[\uD800-\uDBFF]$/;

/**
 * Joins the small pieces of text of an answer, so that the core writes one event per 100 ms and
 * not one per piece. A text that fills an event is given at once, in several parts if longer.
 */
export class TextBatcher {
  readonly #onText: (text: string) => void;
  #waiting = "";
  #timer: NodeJS.Timeout | undefined;

  /** A batcher that gives the joined text to this function. */
  constructor(onText: (text: string) => void) {
    this.#onText = onText;
  }

  /** Adds a piece, given with the others at the end of the delay, by flush(), or once they fill an event. */
  add(text: string): void {
    this.#waiting += text;
    const isEventFull = this.#waiting.length >= EVENT_TEXT_MAX_LENGTH;
    const isDelayStarting = this.#waiting !== "" && this.#timer === undefined;
    if (isEventFull) {
      // So that a flood of text is counted among the events that wait to be written.
      this.#giveWholeCharacters();
    } else if (isDelayStarting) {
      this.#timer = setTimeout(() => {
        this.#giveWholeCharacters();
      }, TEXT_BATCH_DELAY_MS);
    }
  }

  /** Gives the waiting text now: something else happened, which must come after it. */
  flush(): void {
    let rest = this.#waiting;
    this.discard();
    while (rest !== "") {
      const part = cutText(rest, EVENT_TEXT_MAX_LENGTH);
      rest = rest.slice(part.length);
      this.#onText(part);
    }
  }

  /** Forgets the waiting text and stops the delay. */
  discard(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#waiting = "";
  }

  /** Gives the waiting text, except the half of a character, which waits for its other half. */
  #giveWholeCharacters(): void {
    const half = HALF_CHARACTER_AT_END.exec(this.#waiting)?.[0] ?? "";
    this.#waiting = this.#waiting.slice(0, this.#waiting.length - half.length);
    this.flush();
    this.#waiting = half;
  }
}
