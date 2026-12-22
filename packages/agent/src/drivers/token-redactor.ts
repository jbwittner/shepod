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
    let text = this.#held + piece;
    this.#held = "";
    if (this.#token !== "") {
      text = text.replaceAll(this.#token, PLACEHOLDER);
      let heldLength = Math.min(text.length, this.#token.length - 1);
      while (!this.#token.startsWith(text.slice(text.length - heldLength))) {
        heldLength -= 1;
      }
      const shownLength = text.length - heldLength;
      this.#held = text.slice(shownLength);
      text = text.slice(0, shownLength);
    }
    return this.redact(text);
  }

  /** What was held back, once the text has ended. */
  flush(): string {
    const text = this.redact(this.#held);
    this.#held = "";
    return text;
  }
}
