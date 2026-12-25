import { describe, expect, it } from "vitest";

import { TokenRedactor } from "../../../src/drivers/token-redactor.ts";
import {
  CLAUDE_TOKEN,
  JWT_HEADER,
  leaksOf,
  longText,
  madeUpJwt,
  type MadeUpLogin,
  madeUpLogin,
} from "../../helpers.ts";

/** A login with three tokens, and these tokens. */
const LOGIN: MadeUpLogin = madeUpLogin("redacted", 1_800_000_000);
const LOGIN_TOKENS: string[] = [LOGIN.accessToken, LOGIN.idToken, LOGIN.refreshToken];

/** What the driver of Codex asks for. */
const HIDE_JWT = { isAnyJwtHidden: true };

/** The most that may be held back beyond the longest token. */
const MAX_HELD_LENGTH = 16_384;

/** The length of a long text that holds no token, and of the pieces in which it comes. */
const LONG_LENGTH = 10_000;
const PIECE_LENGTH = 7;

describe("TokenRedactor.push", () => {
  it("gives at once a text that cannot be the start of the token", () => {
    expect(new TokenRedactor(() => [CLAUDE_TOKEN]).push("Hello.")).toBe("Hello.");
  });

  it("replaces a token cut over several pieces", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    let given = "";
    for (const character of `it is ${CLAUDE_TOKEN}, there`) {
      given += redactor.push(character);
    }
    expect(given).toBe("it is <token>, there");
  });

  it("holds back only what may start the token, and gives it once it does not", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    expect(redactor.push("yes")).toBe("ye");
    expect(redactor.push(" sir")).toBe("s sir");
  });

  it("gives the text that follows a release, neither twice nor cut", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    expect(redactor.push("yes")).toBe("ye");
    expect(redactor.release()).toBe("s");
    expect(redactor.push(" sir")).toBe(" sir");
  });

  it("gives once a released text of which only the end may still start the token", () => {
    const redactor = new TokenRedactor(() => ["abaabc-0123456789"]);
    redactor.push("aba");
    expect(redactor.release()).toBe("aba");
    expect(redactor.push("b")).toBe("");
    expect(redactor.push("!")).toBe("b!");
  });

  it("replaces a long piece of the token whose first letters were released", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    redactor.push(CLAUDE_TOKEN.slice(0, 10));
    redactor.release();
    expect(redactor.push(CLAUDE_TOKEN.slice(10, 20))).toBe("");
    expect(redactor.push(", cut")).toBe("<token>, cut");
  });

  it("gives every piece as it is without a token", () => {
    expect(new TokenRedactor(() => [""]).push("yes")).toBe("yes");
  });

  it.each(["accessToken", "idToken", "refreshToken"] as const)(
    "never shows the %s of a login, wherever it is cut",
    (name) => {
      const token = LOGIN[name];
      for (let cut = 1; cut < token.length; cut += 1) {
        const redactor = new TokenRedactor(() => LOGIN_TOKENS);
        const given =
          redactor.push(`it is ${token.slice(0, cut)}`) + redactor.push(`${token.slice(cut)}.`);
        expect(given + redactor.flush()).toBe("it is <token>.");
      }
    },
  );

  it("never shows several tokens that come letter by letter", () => {
    const redactor = new TokenRedactor(() => LOGIN_TOKENS);
    let given = "";
    for (const character of `${LOGIN_TOKENS.join(" and ")}, there`) {
      given += redactor.push(character);
    }
    expect(given + redactor.flush()).toBe("<token> and <token> and <token>, there");
  });

  it.each([CLAUDE_TOKEN, LOGIN.accessToken, LOGIN.refreshToken])(
    "never shows 16 letters of a token whose start is missing and that comes letter by letter",
    (token) => {
      const redactor = new TokenRedactor(() => [token]);
      let given = "";
      for (const character of `${token.slice(50)}, cut`) {
        given += redactor.push(character);
      }
      given += redactor.flush();
      expect(leaksOf(given, [token])).toEqual([]);
      expect(given).toMatch(/<token>, cut$/);
    },
  );

  it.each([LOGIN.accessToken, LOGIN.refreshToken])(
    "hides from the second piece on a token that is only known then",
    (token) => {
      const tokens = [CLAUDE_TOKEN];
      const redactor = new TokenRedactor(() => tokens);
      expect(redactor.push("Wait: ")).toBe("Wait: ");
      tokens.push(token);
      expect(redactor.push(`${token}, ${CLAUDE_TOKEN}.`)).toBe("<token>, <token>.");
    },
  );

  it("hides the end of a token that is only known in its middle", () => {
    const token = LOGIN.refreshToken;
    const tokens: string[] = [];
    const redactor = new TokenRedactor(() => tokens);
    const start = token.slice(0, 40);
    expect(redactor.push(start)).toBe(start);
    tokens.push(token);
    expect(redactor.push(`${token.slice(40)}.`)).toBe("<token>.");
  });

  it("looks again at the letters held back when a token becomes known", () => {
    const token = LOGIN.refreshToken;
    // The last of these letters is held back, since it may start the first token.
    const start = token.slice(0, 20);
    const tokens = [`${start.slice(-1)}-another-made-up-token`];
    const redactor = new TokenRedactor(() => tokens);
    expect(redactor.push(start)).toBe(start.slice(0, -1));
    tokens.push(token);
    expect(redactor.push(" cut")).toBe("<token> cut");
  });

  it("keeps the letters held back after a hidden token when another one becomes known", () => {
    const tokens: string[] = [];
    const redactor = new TokenRedactor(() => tokens, HIDE_JWT);
    const given = redactor.push(`${madeUpJwt({ sub: "undeclared" })}.`);
    tokens.push(LOGIN.refreshToken);
    expect(given + redactor.push(" There")).toBe("<token>. There");
  });

  it("hides a JWT that nobody declared, wherever it is cut", () => {
    const token = madeUpJwt({ sub: "undeclared" });
    // From the second letter: the first one alone, which ends so many words, is shown at once.
    for (let cut = 2; cut < token.length; cut += 1) {
      const redactor = new TokenRedactor(() => [], HIDE_JWT);
      const given =
        redactor.push(`it is ${token.slice(0, cut)}`) + redactor.push(`${token.slice(cut)}.`);
      expect(given + redactor.flush()).toBe("it is <token>.");
    }
  });

  it("hides a JWT that nobody declared and that comes letter by letter, not what follows", () => {
    const redactor = new TokenRedactor(() => [], HIDE_JWT);
    let given = "";
    for (const character of `it is ${madeUpJwt({ sub: "undeclared" })}. There`) {
      given += redactor.push(character);
    }
    expect(given + redactor.flush()).toBe("it is e<token>. There");
  });

  it("gives at once a JWT that nobody declared, unless asked to hide any", () => {
    const text = `it is ${madeUpJwt({ sub: "undeclared" })}. There`;
    const redactor = new TokenRedactor(() => []);
    for (const character of text) {
      expect(redactor.push(character)).toBe(character);
    }
  });

  it("gives the header that JWTs share once the text goes on without a token", () => {
    const redactor = new TokenRedactor(() => LOGIN_TOKENS, HIDE_JWT);
    let given = "";
    for (const character of `${JWT_HEADER}. It is ${JWT_HEADER} here`) {
      given += redactor.push(character);
    }
    expect(given + redactor.flush()).toBe(`${JWT_HEADER}. It is ${JWT_HEADER} here`);
  });

  it.each([
    ["any letters", ""],
    ["the start of a JWT", "eyJ"],
    ["the start of a JWT after others", "abc-eyJ"],
  ])("gives whole a long text without a token that starts with %s", (_, start) => {
    const redactor = new TokenRedactor(() => LOGIN_TOKENS, HIDE_JWT);
    const text = start + longText(LONG_LENGTH);
    let given = "";
    for (let position = 0; position < text.length; position += PIECE_LENGTH) {
      given += redactor.push(text.slice(position, position + PIECE_LENGTH));
    }
    expect(given + redactor.flush()).toBe(text);
  });

  it("hides what looks like a JWT that never ends, rather than hold it for ever", () => {
    const redactor = new TokenRedactor(() => [], HIDE_JWT);
    const text = `eyJ${longText(MAX_HELD_LENGTH)}`;
    let given = redactor.push(text.slice(0, MAX_HELD_LENGTH));
    expect(given).toBe("");
    given += redactor.push(text.slice(MAX_HELD_LENGTH));
    expect(given + redactor.push(" end")).toBe("<token> end");
  });
});
