import { describe, expect, it } from "vitest";

import { TokenRedactor } from "../../../src/drivers/token-redactor.ts";
import { CLAUDE_TOKEN } from "../../helpers.ts";

describe("TokenRedactor.push", () => {
  it("gives at once a text that cannot be the start of the token", () => {
    expect(new TokenRedactor(CLAUDE_TOKEN).push("Hello.")).toBe("Hello.");
  });

  it("replaces a token cut over several pieces", () => {
    const redactor = new TokenRedactor(CLAUDE_TOKEN);
    let given = "";
    for (const character of `it is ${CLAUDE_TOKEN}, there`) {
      given += redactor.push(character);
    }
    expect(given).toBe("it is <token>, there");
  });

  it("holds back only what may start the token, and gives it once it does not", () => {
    const redactor = new TokenRedactor(CLAUDE_TOKEN);
    expect(redactor.push("yes")).toBe("ye");
    expect(redactor.push(" sir")).toBe("s sir");
  });

  it("gives the text that follows a release, neither twice nor cut", () => {
    const redactor = new TokenRedactor(CLAUDE_TOKEN);
    expect(redactor.push("yes")).toBe("ye");
    expect(redactor.release()).toBe("s");
    expect(redactor.push(" sir")).toBe(" sir");
  });

  it("gives once a released text of which only the end may still start the token", () => {
    const redactor = new TokenRedactor("abaabc-0123456789");
    redactor.push("aba");
    expect(redactor.release()).toBe("aba");
    expect(redactor.push("b")).toBe("");
    expect(redactor.push("!")).toBe("b!");
  });

  it("replaces a long piece of the token whose first letters were released", () => {
    const redactor = new TokenRedactor(CLAUDE_TOKEN);
    redactor.push(CLAUDE_TOKEN.slice(0, 10));
    redactor.release();
    expect(redactor.push(CLAUDE_TOKEN.slice(10, 20))).toBe("");
    expect(redactor.push(", cut")).toBe("<token>, cut");
  });

  it("gives every piece as it is without a token", () => {
    expect(new TokenRedactor("").push("yes")).toBe("yes");
  });
});
