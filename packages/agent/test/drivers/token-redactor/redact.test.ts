import { describe, expect, it } from "vitest";

import { TokenRedactor } from "../../../src/drivers/token-redactor.ts";
import { CLAUDE_TOKEN } from "../../helpers.ts";

describe("TokenRedactor.redact", () => {
  it("replaces the token everywhere", () => {
    const redactor = new TokenRedactor(CLAUDE_TOKEN);
    expect(redactor.redact(`a ${CLAUDE_TOKEN} b ${CLAUDE_TOKEN}`)).toBe("a <token> b <token>");
  });

  it.each([
    ["start", CLAUDE_TOKEN.slice(20)],
    ["end", CLAUDE_TOKEN.slice(0, -20)],
  ])("replaces a token whose %s is cut", (_, fragment) => {
    const redactor = new TokenRedactor(CLAUDE_TOKEN);
    expect(redactor.redact(`stderr: ${fragment}\nend`)).toBe("stderr: <token>\nend");
  });

  it("keeps the public beginning that every token has", () => {
    const text = "a token starts with sk-ant-oat01-";
    expect(new TokenRedactor(CLAUDE_TOKEN).redact(text)).toBe(text);
  });

  it("replaces a short token", () => {
    expect(new TokenRedactor("invalid").redact("is invalid")).toBe("is <token>");
  });

  it("changes nothing without a token", () => {
    expect(new TokenRedactor("").redact("abc")).toBe("abc");
  });
});
