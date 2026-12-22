import { describe, expect, it } from "vitest";

import { TokenRedactor } from "../../../src/drivers/token-redactor.ts";
import { CLAUDE_TOKEN } from "../../helpers.ts";

describe("TokenRedactor.flush", () => {
  it("gives what was held back, once", () => {
    const redactor = new TokenRedactor(CLAUDE_TOKEN);
    redactor.push("yes");
    expect(redactor.flush()).toBe("s");
    expect(redactor.flush()).toBe("");
  });

  it("does not give again what was released", () => {
    const redactor = new TokenRedactor(CLAUDE_TOKEN);
    redactor.push("s");
    redactor.release();
    expect(redactor.push("k")).toBe("");
    expect(redactor.flush()).toBe("k");
    expect(redactor.push("yes")).toBe("ye");
    expect(redactor.flush()).toBe("s");
  });

  it("replaces the start of a token that never ended", () => {
    const redactor = new TokenRedactor(CLAUDE_TOKEN);
    expect(redactor.push(`it is ${CLAUDE_TOKEN.slice(0, -1)}`)).toBe("it is ");
    expect(redactor.flush()).toBe("<token>");
  });
});
