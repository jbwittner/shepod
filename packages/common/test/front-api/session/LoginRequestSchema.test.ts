import { describe, expect, it } from "vitest";

import { LoginRequestSchema } from "../../../src/index.ts";

describe("LoginRequestSchema", () => {
  it("accepts a token", () => {
    expect(LoginRequestSchema.parse({ token: "a-front-token" })).toEqual({
      token: "a-front-token",
    });
  });

  it("refuses an empty token", () => {
    expect(LoginRequestSchema.safeParse({ token: "" }).success).toBe(false);
  });

  it("refuses a token longer than its bound", () => {
    expect(LoginRequestSchema.safeParse({ token: "a".repeat(1025) }).success).toBe(false);
  });

  it("refuses an unknown field", () => {
    expect(LoginRequestSchema.safeParse({ token: "a-front-token", user: "me" }).success).toBe(
      false,
    );
  });
});
