import { describe, expect, it } from "vitest";

import { isTokenRefusal } from "../../rules.ts";

describe("isTokenRefusal", () => {
  it.each([
    { type: "assistant", error: "authentication_failed" },
    { type: "system", subtype: "api_retry", error_status: 401 },
  ])("is true for %o", (message) => {
    expect(isTokenRefusal(message)).toBe(true);
  });

  it.each([
    { type: "assistant", error: "rate_limit" },
    { type: "assistant", message: { content: [] } },
    { type: "system", subtype: "api_retry", error_status: 529 },
    { type: "result", is_error: true },
    null,
  ])("is false for %o", (message) => {
    expect(isTokenRefusal(message)).toBe(false);
  });
});
