import { describe, expect, it } from "vitest";

import { TokenRedactor } from "../../../src/drivers/token-redactor.ts";
import { CLAUDE_TOKEN, JWT_HEADER, madeUpJwt, madeUpLogin } from "../../helpers.ts";

describe("TokenRedactor.redact", () => {
  it("replaces the token everywhere", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    expect(redactor.redact(`a ${CLAUDE_TOKEN} b ${CLAUDE_TOKEN}`)).toBe("a <token> b <token>");
  });

  it.each([
    ["start", CLAUDE_TOKEN.slice(20)],
    ["end", CLAUDE_TOKEN.slice(0, -20)],
  ])("replaces a token whose %s is cut", (_, fragment) => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    expect(redactor.redact(`stderr: ${fragment}\nend`)).toBe("stderr: <token>\nend");
  });

  it("keeps the public beginning that every token has", () => {
    const text = "a token starts with sk-ant-oat01-";
    expect(new TokenRedactor(() => [CLAUDE_TOKEN]).redact(text)).toBe(text);
  });

  it("replaces a short token", () => {
    expect(new TokenRedactor(() => ["invalid"]).redact("is invalid")).toBe("is <token>");
  });

  it("changes nothing without a token", () => {
    expect(new TokenRedactor(() => [""]).redact("abc")).toBe("abc");
  });

  it("replaces every token of a login, and a long piece of any of them", () => {
    const { accessToken, idToken, refreshToken } = madeUpLogin("redacted", 1_800_000_000);
    const redactor = new TokenRedactor(() => [accessToken, idToken, refreshToken]);
    expect(redactor.redact(`${accessToken} ${idToken}\n${refreshToken}`)).toBe(
      "<token> <token>\n<token>",
    );
    for (const token of [accessToken, idToken, refreshToken]) {
      expect(redactor.redact(`cut: ${token.slice(60)}; ${token.slice(-16)}`)).toBe(
        "cut: <token>; <token>",
      );
    }
  });

  it("replaces a JWT that nobody declared, but not the header that all share", () => {
    const token = madeUpJwt({ sub: "undeclared" });
    const redactor = new TokenRedactor(() => [madeUpJwt({ sub: "declared" })], {
      isAnyJwtHidden: true,
    });
    expect(redactor.redact(`{"token":"${token}"} ${JWT_HEADER}. ${JWT_HEADER}`)).toBe(
      `{"token":"<token>"} ${JWT_HEADER}. ${JWT_HEADER}`,
    );
  });

  it("leaves a JWT that nobody declared, unless asked to hide any", () => {
    const text = `{"token":"${madeUpJwt({ sub: "undeclared" })}"}`;
    expect(new TokenRedactor(() => [CLAUDE_TOKEN]).redact(text)).toBe(text);
  });

  it("changes nothing to a text that comes in pieces", () => {
    const redactor = new TokenRedactor(() => [CLAUDE_TOKEN]);
    redactor.push(CLAUDE_TOKEN.slice(0, 30));
    expect(redactor.redact("yes")).toBe("yes");
    expect(redactor.push(`${CLAUDE_TOKEN.slice(30)}.`)).toBe("<token>.");
  });
});
