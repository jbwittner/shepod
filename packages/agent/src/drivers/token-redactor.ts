/** What replaces a token. */
const PLACEHOLDER = "<token>";

/**
 * Shortest piece of a token that is replaced: longer than "sk-ant-oat01-", the beginning that every
 * token of Claude has, and too long to be found in another text by chance.
 */
const MIN_FRAGMENT_LENGTH = 16;

/** What the first two parts of every JWT start with: `{"`, encoded. */
const JSON_START = "eyJ";

/** What separates the parts of a JWT; at the end of one, it ends a sentence. */
const JWT_SEPARATOR = ".";

/** Fewest letters of that start that wait for the next ones: any word may end with its first letter. */
const MIN_WAITING_JWT_LENGTH = 2;

/** A letter of the parts of a JWT. */
const JWT_LETTER = /[\w-]/;

/** From this length on, what may be the start of a JWT is hidden rather than held back any longer. */
const MAX_JWT_START_LENGTH = 16_384;

/** The header that many JWTs share, and the point that may follow it in a sentence: both are public. */
const PUBLIC_JWT_HEADER: string =
  Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url") + JWT_SEPARATOR;

/** What is looked for in the texts, made once from the tokens so that each letter costs little. */
type TokenIndex = {
  tokens: readonly string[];
  /** The pieces to hide by length: MIN_FRAGMENT_LENGTH, or the length of a shorter token. */
  fragments: Map<number, Set<string>>;
  /** The starts of the tokens that are too short to be hidden, but that the next letters may complete. */
  starts: Set<string>;
  /** The last piece of each token: after it, nothing of the token can follow. */
  ends: Set<string>;
};

/** Makes the index of these tokens, none of them empty; without the header of the JWTs when it is shown. */
function indexTokens(tokens: readonly string[], isHeaderShown: boolean): TokenIndex {
  const fragments = new Map<number, Set<string>>();
  const starts = new Set<string>();
  const ends = new Set<string>();
  for (const token of tokens) {
    const length = Math.min(MIN_FRAGMENT_LENGTH, token.length);
    const pieces = fragments.get(length) ?? new Set<string>();
    fragments.set(length, pieces);
    for (let start = 0; start + length <= token.length; start += 1) {
      const piece = token.slice(start, start + length);
      const isShown = isHeaderShown && PUBLIC_JWT_HEADER.includes(piece);
      if (!isShown) {
        pieces.add(piece);
      }
    }
    ends.add(token.slice(-length));
    for (let startLength = 1; startLength < length; startLength += 1) {
      starts.add(token.slice(0, startLength));
    }
  }
  return { tokens, fragments, starts, ends };
}

/** Recognizes any JWT, `eyJ….eyJ….…`, in a text read letter by letter. */
class JwtReader {
  /** How many of the last letters read may be a JWT, or are one; 0 when they cannot. */
  length = 0;
  /** Whether these letters are a JWT, or were too many to wait any longer. */
  isCertain = false;
  /** Whether the last letter is a separator: it belongs to the JWT only if another part follows. */
  endsWithSeparator = false;
  /** How many letters of JSON_START were found in the current part. */
  #startLength = 0;
  #isSecondPart = false;

  /** Reads the next letter. */
  read(letter: string): void {
    const isJwtLetter = JWT_LETTER.test(letter);
    const isSeparator = letter === JWT_SEPARATOR;
    const hasStart = this.#startLength === JSON_START.length;
    const goesOnInJwt = this.isCertain && (isJwtLetter || (isSeparator && !this.endsWithSeparator));
    const goesOnInPart = !this.isCertain && hasStart && isJwtLetter;
    const endsPart = !this.isCertain && hasStart && isSeparator;
    const goesOnInStart =
      !this.isCertain && !hasStart && letter === JSON_START.charAt(this.#startLength);
    if (goesOnInJwt || goesOnInPart) {
      this.length += 1;
    } else if (endsPart) {
      this.length += 1;
      this.#startLength = 0;
      this.#isSecondPart = true;
    } else if (goesOnInStart) {
      this.length += 1;
      this.#startLength += 1;
    } else {
      this.length = 0;
      this.isCertain = false;
      this.#startLength = 0;
      this.#isSecondPart = false;
      if (letter === JSON_START.charAt(0)) {
        this.length = 1;
        this.#startLength = 1;
      }
    }
    this.endsWithSeparator = isSeparator;
    const isJwt = this.#isSecondPart && this.#startLength === JSON_START.length;
    const isTooLong = isJwtLetter && this.length >= MAX_JWT_START_LENGTH;
    this.isCertain = this.isCertain || isJwt || isTooLong;
  }

  /** How many of the last letters read must wait for the next ones to be shown or hidden. */
  countWaiting(): number {
    let count = 0;
    if (!this.isCertain && this.length >= MIN_WAITING_JWT_LENGTH) {
      count = this.length;
    } else if (this.isCertain && this.endsWithSeparator) {
      count = JWT_SEPARATOR.length;
    }
    return count;
  }
}

/** What a redactor may hide beside the tokens that it is given. */
export type TokenRedactorOptions = {
  /** For Codex, whose tokens are JWTs that a renewal changes: hides whatever has the form of one. */
  isAnyJwtHidden?: boolean;
};

/**
 * Removes tokens from texts, even from a text that comes in pieces: those it is given, which may
 * change at any time, and any JWT when asked to.
 */
export class TokenRedactor {
  readonly #tokens: () => readonly string[];
  readonly #isAnyJwtHidden: boolean;
  #index: TokenIndex;
  #jwt = new JwtReader();
  /** The end of the pieces so far, held back since it may start a token. Read rarely: it may be long. */
  #held = "";
  /** The last letters before #held, and the last ones of all: a token may have started in them. */
  #beforeHeld = "";
  #recent = "";
  /** Whether the letters just before #held were hidden, and the placeholder not given yet. */
  #isHiding = false;

  /** A redactor that holds nothing back yet; the function gives the tokens to hide at each call. */
  constructor(
    tokens: () => readonly string[],
    { isAnyJwtHidden = false }: TokenRedactorOptions = {},
  ) {
    this.#tokens = tokens;
    this.#isAnyJwtHidden = isAnyJwtHidden;
    this.#index = indexTokens([], isAnyJwtHidden);
  }

  /** The text without the tokens, nor any long piece of them: an error may quote a cut token. */
  redact(text: string): string {
    this.#refreshTokens();
    // Another one, since a text that comes in pieces may be in progress here.
    const redactor = new TokenRedactor(this.#tokens, { isAnyJwtHidden: this.#isAnyJwtHidden });
    redactor.#index = this.#index;
    return redactor.push(text) + redactor.flush();
  }

  /** What can be shown of the text once this piece is added; its end waits if it may start a token. */
  push(piece: string): string {
    this.#refreshTokens();
    const { fragments, starts, ends } = this.#index;
    const heldLength = this.#held.length;
    const recentLength = this.#recent.length;
    // Only the new letters are read, with the few before them, never again those held back.
    const lastLetters = this.#recent + piece;
    const text = this.#held + piece;
    let shown = "";
    /** How many letters at the start of the text were shown or hidden. */
    let decidedLength = 0;

    for (let position = 0; position < piece.length; position += 1) {
      if (this.#isAnyJwtHidden) {
        this.#jwt.read(piece.charAt(position));
      }
      let hiddenLength = 0;
      if (this.#jwt.isCertain && !this.#jwt.endsWithSeparator) {
        hiddenLength = this.#jwt.length;
      }
      const lettersEnd = recentLength + position + 1;
      for (const [length, pieces] of fragments) {
        const isFragment =
          lettersEnd >= length && pieces.has(lastLetters.slice(lettersEnd - length, lettersEnd));
        if (isFragment) {
          // With the whole start of a JWT that contains it.
          hiddenLength = Math.max(hiddenLength, length, this.#jwt.length);
        }
      }
      if (hiddenLength > 0) {
        const end = heldLength + position + 1;
        const start = Math.max(decidedLength, end - hiddenLength);
        shown += this.#show(text.slice(decidedLength, start));
        this.#isHiding = true;
        decidedLength = end;
      }
    }

    let waitingLength = Math.min(MIN_FRAGMENT_LENGTH - 1, lastLetters.length);
    while (waitingLength > 0 && !starts.has(lastLetters.slice(-waitingLength))) {
      waitingLength -= 1;
    }
    waitingLength = Math.max(waitingLength, this.#jwt.countWaiting());
    const heldStart = Math.max(decidedLength, text.length - waitingLength);
    shown += this.#show(text.slice(decidedLength, heldStart));
    if (heldStart > 0) {
      const newHeldLength = text.length - heldStart;
      this.#beforeHeld = lastOf(lastLetters.slice(0, lastLetters.length - newHeldLength));
    }
    this.#held = text.slice(heldStart);
    this.#recent = lastOf(lastLetters);
    const isTokenComplete = [...fragments.keys()].some((length) =>
      ends.has(lastLetters.slice(-length)),
    );
    if (this.#isHiding && isTokenComplete) {
      shown += PLACEHOLDER;
      this.#isHiding = false;
    }
    return shown;
  }

  /**
   * What is held back, when too short to be a piece of a token; the text may go on, so these
   * letters still count as the start of a token that the next pieces would complete.
   */
  release(): string {
    this.#refreshTokens();
    let text = "";
    const isShort = Math.max(this.#held.length, this.#jwt.length) < MIN_FRAGMENT_LENGTH;
    if (isShort && !this.#isHiding) {
      text = this.#held;
      this.#held = "";
      this.#beforeHeld = this.#recent;
    }
    return text;
  }

  /** What was held back and not released, once the text has ended. */
  flush(): string {
    this.#refreshTokens();
    let text = this.#held;
    if (this.#isHiding) {
      text = PLACEHOLDER + text;
    }
    this.#held = "";
    this.#beforeHeld = "";
    this.#recent = "";
    this.#isHiding = false;
    this.#jwt = new JwtReader();
    return text;
  }

  /** This text, which can be shown, after the placeholder of what was hidden before it, if any. */
  #show(text: string): string {
    let shown = text;
    if (this.#isHiding && text !== "") {
      shown = PLACEHOLDER + text;
      this.#isHiding = false;
    }
    return shown;
  }

  /** Takes the tokens of now; what is held back is hidden when it holds a piece of a new one. */
  #refreshTokens(): void {
    const tokens = this.#tokens().filter((token) => token !== "");
    const known = this.#index.tokens;
    const isSame =
      tokens.length === known.length && tokens.every((token, index) => token === known[index]);
    if (!isSame) {
      this.#index = indexTokens(tokens, this.#isAnyJwtHidden);
      const letters = this.#beforeHeld + this.#held;
      let holdsNewToken = false;
      for (const [length, pieces] of this.#index.fragments) {
        for (let end = this.#beforeHeld.length + 1; end <= letters.length; end += 1) {
          if (end >= length && pieces.has(letters.slice(end - length, end))) {
            holdsNewToken = true;
          }
        }
      }
      if (holdsNewToken) {
        this.#isHiding = true;
        this.#held = "";
        this.#beforeHeld = this.#recent;
      }
    }
  }
}

/** The last letters of this text, one fewer than the shortest piece that is hidden. */
function lastOf(text: string): string {
  return text.slice(1 - MIN_FRAGMENT_LENGTH);
}
