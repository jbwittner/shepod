import { writeFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { readCoreTokens } from "../../../src/config/secrets.ts";
import { tokensFile } from "../../helpers.ts";

/** The message of the error readCoreTokens throws for this value of SHEPOD_CORE_TOKENS. */
function errorOf(value: string): string {
  let message = "";
  try {
    readCoreTokens({ SHEPOD_CORE_TOKENS: value });
  } catch (error: unknown) {
    message = String(error);
  }
  return message;
}

describe("readCoreTokens", () => {
  it("reads one agent=token pair per entry, separated by commas or spaces", () => {
    const env = { SHEPOD_CORE_TOKENS: " demo=token-demo,\nother-agent=token-other " };
    expect(readCoreTokens(env)).toEqual(
      new Map([
        ["demo", "token-demo"],
        ["other-agent", "token-other"],
      ]),
    );
  });

  it("keeps an equals sign inside a token", () => {
    expect(readCoreTokens({ SHEPOD_CORE_TOKENS: "demo=abc=" })).toEqual(
      new Map([["demo", "abc="]]),
    );
  });

  it("knows no agent when the variable is missing or blank", () => {
    expect(readCoreTokens({})).toEqual(new Map());
    expect(readCoreTokens({ SHEPOD_CORE_TOKENS: " " })).toEqual(new Map());
  });

  it("refuses an entry without a token, naming its position but not its content", () => {
    const message = errorOf("demo=secret-one,other");
    expect(message).toContain("SHEPOD_CORE_TOKENS");
    expect(message).toContain("entry 2");
    expect(message).not.toContain("secret-one");
    expect(errorOf("demo=")).toContain("entry 1");
  });

  it("refuses an invalid agent name without quoting the entry", () => {
    const message = errorOf("Demo_1=secret-one");
    expect(message).toContain("entry 1");
    expect(message).not.toContain("secret-one");
  });

  it("refuses an agent declared twice", () => {
    expect(errorOf("demo=a,demo=b")).toContain("entry 2");
  });

  it("reads the entries of the file that SHEPOD_CORE_TOKENS_FILE names, on each call", () => {
    const file = tokensFile("demo=token-demo\n");
    const env = { SHEPOD_CORE_TOKENS_FILE: file };
    expect(readCoreTokens(env)).toEqual(new Map([["demo", "token-demo"]]));

    writeFileSync(file, "demo=token-demo,\nother=token-other\n");
    expect(readCoreTokens(env)).toEqual(
      new Map([
        ["demo", "token-demo"],
        ["other", "token-other"],
      ]),
    );
  });

  it("reads the variable when the file's one is empty", () => {
    const env = { SHEPOD_CORE_TOKENS: "demo=token-demo", SHEPOD_CORE_TOKENS_FILE: "" };
    expect(readCoreTokens(env)).toEqual(new Map([["demo", "token-demo"]]));
  });

  it("refuses a file that cannot be read, naming the variable", () => {
    const env = { SHEPOD_CORE_TOKENS_FILE: `${tokensFile("")}.missing` };
    expect(() => readCoreTokens(env)).toThrow(
      "SHEPOD_CORE_TOKENS_FILE: cannot read the file (ENOENT)",
    );
  });

  it("refuses a malformed file, naming its variable but not its content", () => {
    const env = { SHEPOD_CORE_TOKENS_FILE: tokensFile("demo=secret-one,other") };
    expect(() => readCoreTokens(env)).toThrow(
      new Error("SHEPOD_CORE_TOKENS_FILE: entry 2 is not <agent>=<token>"),
    );
  });

  it("refuses the variable and the file together", () => {
    const env = {
      SHEPOD_CORE_TOKENS: "demo=token-demo",
      SHEPOD_CORE_TOKENS_FILE: tokensFile("demo=token-demo"),
    };
    expect(() => readCoreTokens(env)).toThrow(
      new Error("set either SHEPOD_CORE_TOKENS or SHEPOD_CORE_TOKENS_FILE, not both"),
    );
  });
});
