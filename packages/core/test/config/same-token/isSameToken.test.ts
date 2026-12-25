import { describe, expect, it } from "vitest";

import { isSameToken } from "../../../src/config/same-token.ts";

describe("isSameToken", () => {
  it("accepts the same token only", () => {
    expect(isSameToken("token-of-démo", "token-of-démo")).toBe(true);
    expect(isSameToken("token-of-demo", "token-of-dema")).toBe(false);
  });

  it("refuses a token of another length, the start of the expected one included", () => {
    expect(isSameToken("token", "token-of-demo")).toBe(false);
    expect(isSameToken("token-of-demo-1", "token-of-demo")).toBe(false);
    expect(isSameToken("", "token-of-demo")).toBe(false);
  });
});
