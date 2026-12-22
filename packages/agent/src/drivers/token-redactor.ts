/** What replaces the token. */
const PLACEHOLDER = "<token>";

/**
 * Shortest piece of the token that is replaced: longer than "sk-ant-oat01-", the beginning that
 * every token has, and too long to be found in another text by chance.
 */
const MIN_FRAGMENT_LENGTH = 16;

/** Removes one token from texts, even from a text that comes in pieces; does nothing for an empty token. */
export class TokenRedactor {
  readonly #token: string;
  readonly #minLength: number;
  /** The end of the pieces so far, held back since it may be the start of the token. */
  #held = "";
  /** How many letters at the start of #held were released: already shown, they may still start the token. */
  #releasedLength = 0;

  /** A redactor that holds nothing back yet. */
  constructor(token: string) {
    this.#token = token;
    this.#minLength = Math.min(MIN_FRAGMENT_LENGTH, token.length);
  }

  /** The text without the token, nor any long piece of it: an error may quote a cut token. */
  redact(text: string): string {
    let redacted = text;
    if (this.#token !== "") {
      redacted = "";
      let position = 0;
      while (position < text.length) {
        let end = position;
        while (end < text.length && this.#token.includes(text.slice(position, end + 1))) {
          end += 1;
        }
        if (end - position >= this.#minLength) {
          redacted += PLACEHOLDER;
          position = end;
        } else {
          redacted += text.charAt(position);
          position += 1;
        }
      }
    }
    return redacted;
  }

  /** What can be shown of the text once this piece is added; its end waits if it may start the token. */
  push(piece: string): string {
    const released = this.#held.slice(0, this.#releasedLength);
    let text = this.#held + piece;
    this.#held = "";
    this.#releasedLength = 0;
    if (this.#token !== "") {
      text = text.replaceAll(this.#token, PLACEHOLDER);
      let heldLength = Math.min(text.length, this.#token.length - 1);
      while (!this.#token.startsWith(text.slice(text.length - heldLength))) {
        heldLength -= 1;
      }
      const shownLength = text.length - heldLength;
      this.#held = text.slice(shownLength);
      if (text.startsWith(released)) {
        this.#releasedLength = Math.max(0, released.length - shownLength);
      }
      text = text.slice(0, shownLength);
    }
    return withoutReleased(this.redact(text), released);
  }

  /**
   * What is held back, when too short to be a piece of the token; the text may go on, so these
   * letters still count as the start of a token that the next pieces would complete.
   */
  release(): string {
    let text = "";
    if (this.#held.length < this.#minLength) {
      text = this.#held.slice(this.#releasedLength);
      this.#releasedLength = this.#held.length;
    }
    return text;
  }

  /** What was held back and not released, once the text has ended. */
  flush(): string {
    const released = this.#held.slice(0, this.#releasedLength);
    const text = withoutReleased(this.redact(this.#held), released);
    this.#held = "";
    this.#releasedLength = 0;
    return text;
  }
}

/** This redacted text without the start that was released; a placeholder that replaces it stays. */
function withoutReleased(text: string, released: string): string {
  let sameLength = 0;
  while (sameLength < released.length && text.charAt(sameLength) === released.charAt(sameLength)) {
    sameLength += 1;
  }
  return text.slice(sameLength);
}
