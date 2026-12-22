import { describe, expect, it } from "vitest";

import { readRepositoryToken } from "../../../src/config/secrets.ts";

const URL = "https://github.com/me/config";

describe("readRepositoryToken", () => {
  it("gives the token, without its outer spaces", () => {
    const env = { SHEPOD_CONFIG_REPOSITORY_URL: URL, SHEPOD_CONFIG_REPOSITORY_TOKEN: " abc \n" };
    expect(readRepositoryToken(env)).toBe("abc");
  });

  it.each([undefined, "", " "])("gives nothing for %j: the repository is public", (token) => {
    const env = { SHEPOD_CONFIG_REPOSITORY_URL: URL, SHEPOD_CONFIG_REPOSITORY_TOKEN: token };
    expect(readRepositoryToken(env)).toBeUndefined();
  });

  it("refuses a token without a repository, without quoting it", () => {
    expect(() => readRepositoryToken({ SHEPOD_CONFIG_REPOSITORY_TOKEN: "SECRET" })).toThrow(
      new Error("SHEPOD_CONFIG_REPOSITORY_TOKEN needs SHEPOD_CONFIG_REPOSITORY_URL"),
    );
  });

  it("refuses a token on several lines, which would add a header, without quoting it", () => {
    const token = "SECRET\r\nX-Other: 1";
    const env = { SHEPOD_CONFIG_REPOSITORY_URL: URL, SHEPOD_CONFIG_REPOSITORY_TOKEN: token };
    expect(() => readRepositoryToken(env)).toThrow(
      new Error("SHEPOD_CONFIG_REPOSITORY_TOKEN must hold no space nor line break"),
    );
  });
});
