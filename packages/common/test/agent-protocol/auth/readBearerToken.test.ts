import { describe, expect, it } from "vitest";

import { readBearerToken } from "../../../src/index.ts";

describe("readBearerToken", () => {
  it("returns the token of a Bearer header, without surrounding spaces", () => {
    expect(readBearerToken("Bearer abc123")).toBe("abc123");
    expect(readBearerToken("Bearer  abc123 ")).toBe("abc123");
  });

  it("returns undefined when the header is missing", () => {
    expect(readBearerToken(undefined)).toBeUndefined();
  });

  it("returns undefined for another authentication scheme", () => {
    expect(readBearerToken("Basic dXNlcjpwYXNz")).toBeUndefined();
    expect(readBearerToken("abc123")).toBeUndefined();
  });

  it("returns undefined when the token is empty", () => {
    expect(readBearerToken("Bearer ")).toBeUndefined();
    expect(readBearerToken("Bearer    ")).toBeUndefined();
  });
});
