import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readDatabaseUrl } from "../../../src/config/config.ts";

/** Writes a database_url file holding this text, and returns its path. */
function urlFile(text: string): string {
  const file = join(mkdtempSync(join(tmpdir(), "shepod-database-")), "database_url");
  writeFileSync(file, text);
  return file;
}

/** The message of the error readDatabaseUrl throws for this file. */
function errorOf(file: string): string {
  let message = "";
  try {
    readDatabaseUrl(file);
  } catch (error: unknown) {
    message = String(error);
  }
  return message;
}

describe("readDatabaseUrl", () => {
  it("returns the URL without its trailing newline", () => {
    const file = urlFile("postgres://shepod:secret@postgres:5432/shepod\n");
    expect(readDatabaseUrl(file)).toBe("postgres://shepod:secret@postgres:5432/shepod");
  });

  it("accepts the postgresql scheme", () => {
    const file = urlFile("postgresql://shepod:secret@postgres/shepod");
    expect(readDatabaseUrl(file)).toBe("postgresql://shepod:secret@postgres/shepod");
  });

  it("refuses a missing file", () => {
    const missing = join(mkdtempSync(join(tmpdir(), "shepod-database-")), "database_url");
    expect(errorOf(missing)).toContain("database_url");
  });

  it("refuses an empty file", () => {
    expect(errorOf(urlFile("\n"))).toContain("database_url");
  });

  it("refuses a value that is not a URL", () => {
    expect(errorOf(urlFile("not a url"))).toContain("database_url");
  });

  it("refuses another scheme without quoting the URL", () => {
    const message = errorOf(urlFile("mysql://shepod:secret@host/shepod"));
    expect(message).toContain("database_url");
    expect(message).not.toContain("secret");
  });
});
