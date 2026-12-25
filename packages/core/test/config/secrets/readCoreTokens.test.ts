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
    const env = { SHEPOD_CORE_TOKENS: " demo=token-of-demo,\nother-agent=token-of-other " };
    expect(readCoreTokens(env)).toEqual(
      new Map([
        ["demo", "token-of-demo"],
        ["other-agent", "token-of-other"],
      ]),
    );
  });

  it("keeps an equals sign inside a token", () => {
    expect(readCoreTokens({ SHEPOD_CORE_TOKENS: "demo=abcdefghijk=" })).toEqual(
      new Map([["demo", "abcdefghijk="]]),
    );
  });

  it("knows no agent when the variable is missing or blank", () => {
    expect(readCoreTokens({})).toEqual(new Map());
    expect(readCoreTokens({ SHEPOD_CORE_TOKENS: " " })).toEqual(new Map());
  });

  it("refuses an entry without a token, naming its position but not its content", () => {
    const message = errorOf("demo=secret-of-one,other");
    expect(message).toContain("SHEPOD_CORE_TOKENS");
    expect(message).toContain("entry 2");
    expect(message).not.toContain("secret-of-one");
    expect(errorOf("demo=")).toContain("entry 1");
  });

  it("refuses an invalid agent name without quoting the entry", () => {
    const message = errorOf("Demo_1=secret-of-one");
    expect(message).toContain("entry 1");
    expect(message).not.toContain("secret-of-one");
  });

  it("refuses an agent declared twice", () => {
    expect(errorOf("demo=token-of-demo,demo=token-of-other")).toContain("entry 2");
  });

  it("refuses a token given to two agents, without quoting it: one of them could never connect", () => {
    const message = errorOf("demo=secret-of-both,other=secret-of-both");
    expect(message).toContain("SHEPOD_CORE_TOKENS: entry 2 has the token of another agent");
    expect(message).not.toContain("secret-of-both");
  });

  it("refuses a token shorter than 12 characters, without quoting it", () => {
    const message = errorOf("demo=token-of-demo,other=secret-one1");
    expect(message).toContain("SHEPOD_CORE_TOKENS: the token of entry 2 is under 12 characters");
    expect(message).not.toContain("secret-one1");
    expect(errorOf("demo=secret-one12")).toBe("");
  });

  it("reads the entries of the file that SHEPOD_CORE_TOKENS_FILE names, on each call", () => {
    const file = tokensFile("demo=token-of-demo\n");
    const env = { SHEPOD_CORE_TOKENS_FILE: file };
    expect(readCoreTokens(env)).toEqual(new Map([["demo", "token-of-demo"]]));

    writeFileSync(file, "demo=token-of-demo,\nother=token-of-other\n");
    expect(readCoreTokens(env)).toEqual(
      new Map([
        ["demo", "token-of-demo"],
        ["other", "token-of-other"],
      ]),
    );
  });

  it("reads the variable when the file's one is empty", () => {
    const env = { SHEPOD_CORE_TOKENS: "demo=token-of-demo", SHEPOD_CORE_TOKENS_FILE: "" };
    expect(readCoreTokens(env)).toEqual(new Map([["demo", "token-of-demo"]]));
  });

  it("refuses a file that cannot be read, naming the variable", () => {
    const env = { SHEPOD_CORE_TOKENS_FILE: `${tokensFile("")}.missing` };
    expect(() => readCoreTokens(env)).toThrow(
      "SHEPOD_CORE_TOKENS_FILE: cannot read the file (ENOENT)",
    );
  });

  it("refuses a malformed file, naming its variable but not its content", () => {
    const env = { SHEPOD_CORE_TOKENS_FILE: tokensFile("demo=secret-of-one,other") };
    expect(() => readCoreTokens(env)).toThrow(
      new Error("SHEPOD_CORE_TOKENS_FILE: entry 2 is not <agent>=<token>"),
    );
  });

  it("refuses the variable and the file together", () => {
    const env = {
      SHEPOD_CORE_TOKENS: "demo=token-of-demo",
      SHEPOD_CORE_TOKENS_FILE: tokensFile("demo=token-of-demo"),
    };
    expect(() => readCoreTokens(env)).toThrow(
      new Error("set either SHEPOD_CORE_TOKENS or SHEPOD_CORE_TOKENS_FILE, not both"),
    );
  });
});
