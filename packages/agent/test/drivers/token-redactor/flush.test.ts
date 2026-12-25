import { describe, expect, it } from "vitest";

import { TokenRedactor } from "../../../src/drivers/token-redactor.ts";
import { CLAUDE_TOKEN, JWT_HEADER, madeUpJwt } from "../../helpers.ts";

describe("TokenRedactor.flush", () => {
  it("gives what was held back, once", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    redactor.push("yes");
    expect(redactor.flush()).toBe("s");
    expect(redactor.flush()).toBe("");
  });

  it("does not give again what was released", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    redactor.push("s");
    redactor.release();
    expect(redactor.push("k")).toBe("");
    expect(redactor.flush()).toBe("k");
    expect(redactor.push("yes")).toBe("ye");
    expect(redactor.flush()).toBe("s");
  });

  it("replaces the start of a token that never ended", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    expect(redactor.push(`it is ${CLAUDE_TOKEN.slice(0, -1)}`)).toBe("it is ");
    expect(redactor.flush()).toBe("<token>");
  });

  it("replaces a JWT that nobody declared and that never ended", () => {
    const redactor = new TokenRedactor(() => [], { isAnyJwtHidden: true });
    const token = madeUpJwt({ sub: "undeclared" });
    expect(redactor.push(`it is ${token.slice(0, -1)}`)).toBe("it is ");
    expect(redactor.flush()).toBe("<token>");
    expect(redactor.push("yes")).toBe("yes");
  });

  it("gives the header that JWTs share, and the point that ends a sentence", () => {
    const token = madeUpJwt({ sub: "declared" });
    const redactor = new TokenRedactor(() => [token], { isAnyJwtHidden: true });
    expect(redactor.push(`${JWT_HEADER}.`) + redactor.flush()).toBe(`${JWT_HEADER}.`);
    expect(redactor.push(`${token}.`) + redactor.flush()).toBe("<token>.");
  });
});
