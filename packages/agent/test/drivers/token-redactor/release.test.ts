import { describe, expect, it } from "vitest";

import { TokenRedactor } from "../../../src/drivers/token-redactor.ts";
import { CLAUDE_TOKEN, madeUpJwt } from "../../helpers.ts";

/** Fewest letters of the token that are always hidden. */
const HIDDEN_LENGTH = 16;

describe("TokenRedactor.release", () => {
  it("gives the letters held back, once", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    redactor.push("yes");
    expect(redactor.release()).toBe("s");
    expect(redactor.release()).toBe("");
  });

  it("keeps a start long enough to be a piece of the token", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    redactor.push(CLAUDE_TOKEN.slice(0, HIDDEN_LENGTH));
    expect(redactor.release()).toBe("");
    expect(redactor.flush()).toBe("<token>");
  });

  it("never lets the token pass, wherever it is cut and however small the pieces that follow", () => {
    for (let cut = 1; cut < CLAUDE_TOKEN.length; cut += 1) {
      const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
      let given = redactor.push(CLAUDE_TOKEN.slice(0, cut)) + redactor.release();
      for (const character of `${CLAUDE_TOKEN.slice(cut)}.`) {
        given += redactor.push(character);
      }
      let released = "";
      if (cut < HIDDEN_LENGTH) {
        released = CLAUDE_TOKEN.slice(0, cut);
      }
      expect(given).toBe(`${released}<token>.`);
    }
  });

  it("never lets the token pass when every one of its letters is followed by a release", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    let given = "";
    for (const character of `${CLAUDE_TOKEN}.`) {
      given += redactor.push(character) + redactor.release();
    }
    expect(given).toBe(`${CLAUDE_TOKEN.slice(0, HIDDEN_LENGTH - 1)}<token>.`);
  });

  it("gives nothing when nothing is held back", () => {
    expect(new TokenRedactor(() => [""]).release()).toBe("");
  });

  it("never lets a JWT pass when every one of its letters is followed by a release", () => {
    const token = madeUpJwt({ sub: "released" });
    for (const tokens of [[], [token]]) {
      const redactor = new TokenRedactor(() => tokens, { isAnyJwtHidden: true });
      let given = "";
      for (const character of `${token}.`) {
        given += redactor.push(character) + redactor.release();
      }
      given += redactor.flush();
      expect(given).toBe(`${token.slice(0, HIDDEN_LENGTH - 1)}<token>.`);
    }
  });
});
