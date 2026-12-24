import { describe, expect, it } from "vitest";

import { readOpenaiKey } from "../../../src/config/secrets.ts";

describe("readOpenaiKey", () => {
  it("reads the key of SHEPOD_OPENAI_API_KEY without its surrounding spaces", () => {
    expect(readOpenaiKey({ SHEPOD_OPENAI_API_KEY: " abc\n" })).toBe("abc");
  });

  it("is undefined when SHEPOD_OPENAI_API_KEY is missing or blank", () => {
    expect(readOpenaiKey({ SHEPOD_CORE_TOKEN: "abc" })).toBeUndefined();
    expect(readOpenaiKey({ SHEPOD_OPENAI_API_KEY: " \n" })).toBeUndefined();
  });
});
