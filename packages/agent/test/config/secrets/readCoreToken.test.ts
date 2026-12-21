import { describe, expect, it } from "vitest";

import { readCoreToken } from "../../../src/config/secrets.ts";

describe("readCoreToken", () => {
  it("reads the token of SHEPOD_CORE_TOKEN without its surrounding spaces", () => {
    expect(readCoreToken({ SHEPOD_CORE_TOKEN: " abc\n" })).toBe("abc");
  });

  it("is undefined when SHEPOD_CORE_TOKEN is missing or blank", () => {
    expect(readCoreToken({})).toBeUndefined();
    expect(readCoreToken({ SHEPOD_CORE_TOKEN: " \n" })).toBeUndefined();
  });
});
