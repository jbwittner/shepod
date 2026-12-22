import { describe, expect, it } from "vitest";

import { readClaudeToken } from "../../../src/config/secrets.ts";

describe("readClaudeToken", () => {
  it("reads the token of SHEPOD_CLAUDE_OAUTH_TOKEN without its surrounding spaces", () => {
    expect(readClaudeToken({ SHEPOD_CLAUDE_OAUTH_TOKEN: " abc\n" })).toBe("abc");
  });

  it("is undefined when SHEPOD_CLAUDE_OAUTH_TOKEN is missing or blank", () => {
    expect(readClaudeToken({ SHEPOD_CORE_TOKEN: "abc" })).toBeUndefined();
    expect(readClaudeToken({ SHEPOD_CLAUDE_OAUTH_TOKEN: " \n" })).toBeUndefined();
  });
});
