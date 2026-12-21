import { describe, expect, it } from "vitest";

import { readFrontToken } from "../../../src/config/secrets.ts";

/** The message of the error readFrontToken throws for this value of SHEPOD_FRONT_TOKEN. */
function errorOf(value: string | undefined): string {
  let message = "";
  try {
    readFrontToken({ SHEPOD_FRONT_TOKEN: value });
  } catch (error: unknown) {
    message = String(error);
  }
  return message;
}

describe("readFrontToken", () => {
  it("returns the token of SHEPOD_FRONT_TOKEN without its surrounding spaces", () => {
    expect(readFrontToken({ SHEPOD_FRONT_TOKEN: " the-front-token-of-a-test\n" })).toBe(
      "the-front-token-of-a-test",
    );
  });

  it("refuses a missing or blank variable, so that the core never runs without a sign-in", () => {
    expect(errorOf(undefined)).toContain("SHEPOD_FRONT_TOKEN");
    expect(errorOf(" \n")).toContain("SHEPOD_FRONT_TOKEN");
  });

  it("refuses a token shorter than 16 characters, without quoting it", () => {
    const message = errorOf("short-secret");
    expect(message).toContain("SHEPOD_FRONT_TOKEN");
    expect(message).not.toContain("short-secret");
  });

  it("refuses a token longer than the sign-in form accepts, without quoting it", () => {
    const token = "x".repeat(1025);
    const message = errorOf(token);
    expect(message).toContain("SHEPOD_FRONT_TOKEN");
    expect(message).not.toContain(token);
  });
});
