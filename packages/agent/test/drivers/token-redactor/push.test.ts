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

  it("gives every piece as it is without a token", () => {
    expect(new TokenRedactor("").push("yes")).toBe("yes");
  });
});
