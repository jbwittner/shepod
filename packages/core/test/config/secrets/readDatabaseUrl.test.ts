import { describe, expect, it } from "vitest";

import { readDatabaseUrl } from "../../../src/config/secrets.ts";

/** The message of the error readDatabaseUrl throws for this value of SHEPOD_DATABASE_URL. */
function errorOf(value: string | undefined): string {
  let message = "";
  try {
    readDatabaseUrl({ SHEPOD_DATABASE_URL: value });
  } catch (error: unknown) {
    message = String(error);
  }
  return message;
}

describe("readDatabaseUrl", () => {
  it("returns the URL of SHEPOD_DATABASE_URL without its surrounding spaces", () => {
    const env = { SHEPOD_DATABASE_URL: "postgres://shepod:secret@postgres:5432/shepod\n" };
    expect(readDatabaseUrl(env)).toBe("postgres://shepod:secret@postgres:5432/shepod");
  });

  it("accepts the postgresql scheme", () => {
    const env = { SHEPOD_DATABASE_URL: "postgresql://shepod:secret@postgres/shepod" };
    expect(readDatabaseUrl(env)).toBe("postgresql://shepod:secret@postgres/shepod");
  });

  it("refuses a missing or blank variable", () => {
    expect(errorOf(undefined)).toContain("SHEPOD_DATABASE_URL");
    expect(errorOf(" \n")).toContain("SHEPOD_DATABASE_URL");
  });

  it("refuses a value that is not a URL, without quoting it", () => {
    const message = errorOf("not a secret url");
    expect(message).toContain("SHEPOD_DATABASE_URL");
    expect(message).not.toContain("secret");
  });

  it("refuses another scheme without quoting the URL", () => {
    const message = errorOf("mysql://shepod:secret@host/shepod");
    expect(message).toContain("SHEPOD_DATABASE_URL");
    expect(message).not.toContain("secret");
  });
});
