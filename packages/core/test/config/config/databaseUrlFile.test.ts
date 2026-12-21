import { describe, expect, it } from "vitest";
import { databaseUrlFile, readConfig } from "../../../src/config/config.ts";

describe("databaseUrlFile", () => {
  it("is the database_url file of the secrets folder", () => {
    expect(databaseUrlFile(readConfig({ SHEPOD_SECRETS_DIR: "/secrets" }))).toBe(
      "/secrets/database_url",
    );
  });
});
